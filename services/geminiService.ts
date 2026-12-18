import type {
  DepartmentType,
  Location,
  Personnel,
  PersonnelType,
  PlanningConditions,
  RosterAssignment,
} from '../types';
import { generateClosedLoopRoster } from './rosterEngine';

export interface RosterStreamProgress {
  percent: number;
  stage: string;
}

export const generateRoster = async (
  department: DepartmentType,
  personnelType: PersonnelType,
  personnel: Personnel[],
  locations: Location[],
  conditions: PlanningConditions,
  onProgress?: (progress: RosterStreamProgress) => void
): Promise<RosterAssignment[]> => {
  return generateClosedLoopRoster(
    department,
    personnelType,
    personnel,
    locations,
    conditions,
    onProgress
  );
};