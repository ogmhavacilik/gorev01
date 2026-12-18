import React, { useEffect } from 'react';
import { GraduationCap, MapPin, X } from 'lucide-react';

interface StudentPilotInfoModalProps {
  personName: string | null;
  onClose: () => void;
}

const StudentPilotInfoModal: React.FC<StudentPilotInfoModalProps> = ({
  personName,
  onClose,
}) => {
  useEffect(() => {
    if (!personName) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [personName, onClose]);

  if (!personName) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-pilot-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="bg-sky-50 border-b border-sky-100 px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-600 text-white shrink-0">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <h3
                id="student-pilot-modal-title"
                className="text-sm font-bold text-slate-900"
              >
                Karain Eğitim Merkezi Bilgilendirmesi
              </h3>
              <p className="text-[11px] text-sky-700 font-medium">
                AT-802 · Öğrenci Pilot Eğitim Kuralı
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1 rounded-lg transition-colors"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs text-slate-700 leading-relaxed">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2.5">
            <MapPin className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-slate-900">{personName}</span> personeli{' '}
              <span className="font-semibold text-sky-800">Öğrenci Pilot</span> olarak
              seçildi.
            </div>
          </div>

          <p>
            <strong>Antalya · Karain Eğitim Merkezi</strong> yalnızca eğitim yeri olduğundan,
            bu personele diğer dış bölgelere görev yazılmaz; <strong>yalnızca Antalya</strong>{' '}
            görevi planlanır.
          </p>

          <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200 text-sky-900 font-medium">
            Planlama Döngüsü: Sezon boyunca{' '}
            <span className="font-bold">14 Gün Antalya Görevi → FMI → 14 Gün Antalya Görevi → FMI</span>{' '}
            sırası kesintisiz uygulanır (seçilen tüm Öğrenci Pilotlar aynı şekilde devam eder).
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-semibold transition-colors"
          >
            Anlaşıldı
          </button>
        </div>
      </div>
    </div>
  );
};

export default StudentPilotInfoModal;
