import {
  DepartmentType,
  Personnel,
  PersonnelType,
  YoklamaSourceRecord,
  YoklamaSyncResponse,
} from '../types';
import {
  findDefaultPilotSecondaryAssignment,
  getRoleDefinitions,
  isBell429TasraPerson,
  normalizeBell429Pilot,
  sortPersonnelMasterPool,
} from '../constants/planningConfig';

export const fetchYoklamaSync = async (options?: {
  pilotUrl?: string;
  techUrl?: string;
}): Promise<YoklamaSyncResponse> => {
  const response = await fetch('/api/yoklama/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pilotUrl: options?.pilotUrl,
      techUrl: options?.techUrl,
    }),
  });

  if (!response.ok) {
    throw new Error('Yoklama sistemine bağlanırken sunucu hatası oluştu.');
  }

  return (await response.json()) as YoklamaSyncResponse;
};

export interface ReconcileResult {
  nextPersonnel: Personnel[];
  addedCount: number;
  removedCount: number;
  matchedCount: number;
}

export const reconcilePersonnelWithYoklama = (
  existingPersonnel: Personnel[],
  records: YoklamaSourceRecord[],
  department: DepartmentType,
  personnelType: PersonnelType,
  sourceHasRows = false
): ReconcileResult => {
  const filtered = records
    .filter(
      r =>
        (department === 'TÜMÜ' || r.department === department) &&
        r.personnelType === personnelType
    )
    .sort((a, b) => a.orderNo - b.orderNo);

  if (filtered.length === 0) {
    if (sourceHasRows) {
      const remainingManual = existingPersonnel.filter(p => !p.id.startsWith('p-live-'));
      const removedCount = existingPersonnel.length - remainingManual.length;
      if (removedCount > 0) {
        return {
          nextPersonnel: remainingManual,
          addedCount: 0,
          removedCount,
          matchedCount: 0,
        };
      }
    }
    return {
      nextPersonnel: existingPersonnel,
      addedCount: 0,
      removedCount: 0,
      matchedCount: 0,
    };
  }

  const defs = getRoleDefinitions(personnelType);
  const existingByName = new Map<string, Personnel>();
  existingPersonnel.forEach(p => {
    existingByName.set(p.name.trim().toLocaleLowerCase('tr'), p);
  });

  const seenNames = new Set<string>();
  let addedCount = 0;
  let matchedCount = 0;

  const rawNextPersonnel: Personnel[] = filtered.map((rec, idx) => {
    const key = rec.name.trim().toLocaleLowerCase('tr');
    seenNames.add(key);

    const existing = existingByName.get(key);
    const resolvedUnit = rec.department !== 'TÜMÜ' ? rec.department : existing?.fleetUnit;
    const recDefs = getRoleDefinitions(personnelType, resolvedUnit || department);
    const autoSec = personnelType === 'Pilot' ? findDefaultPilotSecondaryAssignment(rec.name) : null;
    const resolvedOrderNo =
      department === 'TÜMÜ' ? idx + 1 : rec.orderNo || idx + 1;

    if (existing) {
      matchedCount += 1;
      const isDby = Boolean(existing.isDaireBaskanYrd || autoSec?.isDby || existing.role === 'Daire Başkan Yardımcısı');
      const keepExistingRole = Boolean(defs[existing.role]);
      const finalRole = isDby
        ? 'Daire Başkan Yardımcısı'
        : keepExistingRole
        ? existing.role
        : autoSec
        ? autoSec.role
        : rec.mappedRole;
      const finalDef = recDefs[finalRole] || defs[finalRole] || Object.values(defs)[0];
      return normalizeBell429Pilot(
        {
          ...existing,
          orderNo: resolvedOrderNo,
          name: rec.name,
          role: finalRole,
          experience:
            personnelType === 'Pilot'
              ? finalRole === 'Daire Başkan Yardımcısı'
                ? existing.experience
                : finalDef.exp
              : existing.experience,
          workloadFactor: isDby ? 0.5 : existing.workloadFactor,
          ankaraFactor: isDby ? 1.5 : existing.ankaraFactor,
          fleetUnit: resolvedUnit,
          amirlik: existing.amirlik || autoSec?.amirlik || '',
          secondaryResponsibilities:
            existing.secondaryResponsibilities && existing.secondaryResponsibilities.length > 0
              ? existing.secondaryResponsibilities
              : autoSec
              ? [autoSec.title]
              : [],
          isDaireBaskanYrd: isDby,
          isTasra:
            typeof existing.isTasra === 'boolean'
              ? existing.isTasra
              : resolvedUnit === 'Bell-429' && isBell429TasraPerson({ name: rec.name }),
        },
        personnelType,
        resolvedUnit || department
      );
    }

    addedCount += 1;
    const isDby = Boolean(autoSec?.isDby || rec.mappedRole === 'Daire Başkan Yardımcısı');
    const assignedRole = isDby
      ? 'Daire Başkan Yardımcısı'
      : autoSec
      ? autoSec.role
      : rec.mappedRole;
    const roleDef = recDefs[assignedRole] || defs[assignedRole] || Object.values(defs)[0];
    return normalizeBell429Pilot(
      {
        id: `p-live-${department === 'TÜMÜ' ? rec.department : department}-${Date.now()}-${idx}`,
        orderNo: resolvedOrderNo,
        name: rec.name,
        role: assignedRole,
        experience: roleDef.exp,
        workloadFactor: isDby ? 0.5 : roleDef.duty,
        ankaraFactor: isDby ? 1.5 : roleDef.ankara,
        previousDutyDays: 0,
        fleetUnit: resolvedUnit,
        amirlik: autoSec?.amirlik || '',
        secondaryResponsibilities: autoSec ? [autoSec.title] : [],
        isDaireBaskanYrd: isDby,
        isTasra: resolvedUnit === 'Bell-429' && isBell429TasraPerson({ name: rec.name }),
        excuses: [],
      },
      personnelType,
      resolvedUnit || department
    );
  });

  const nextPersonnel = sortPersonnelMasterPool(rawNextPersonnel).map((p, i) => ({
    ...p,
    orderNo: i + 1,
  }));

  const removedCount = existingPersonnel.filter(
    p => !seenNames.has(p.name.trim().toLocaleLowerCase('tr'))
  ).length;

  return {
    nextPersonnel,
    addedCount,
    removedCount,
    matchedCount,
  };
};
