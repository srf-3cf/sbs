import { X, LogOut, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { formatToman } from '../utils/format';

interface AuthModalProps {
  onClose: () => void;
  defaultTab?: 'phone' | 'google';
}

export default function AuthModal({ onClose }: AuthModalProps) {
  const {
    user,
    phoneUser,
    role,
    walletBalance,
    displayIdentity,
    signOutUser,
  } = useAuth();

  if (!user && !phoneUser) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0B1C16]/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="store-card animate-pop-in w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5">
          <div className="w-10 h-1 rounded-full bg-[#D6CEC0]" />
        </div>
        <div className="px-5 py-4 border-b border-[#EFEAE0] flex items-center justify-between">
          <h2 className="text-base font-extrabold text-[#14211C]">حساب کاربری</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="min-h-[38px] min-w-[38px] rounded-xl hover:bg-[#FAF7F2] flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 space-y-4">
          <div className="flex items-center gap-3 p-4 rounded-2xl bg-[#0B5D47]/[0.07] border border-[#0B5D47]/15">
            <div className="w-11 h-11 rounded-2xl bg-[#0B5D47]/15 text-[#0B5D47] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-[#14211C] truncate" dir="ltr" style={{ textAlign: 'right' }}>
                {displayIdentity}
              </p>
              <p className="text-xs text-[#5B645E] mt-0.5">
                سطح دسترسی:{' '}
                {role === 'admin'
                  ? 'مدیر فروشگاه'
                  : role === 'staff'
                  ? 'اپراتور / فروشنده'
                  : 'مشتری'}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#FAF7F2] border border-[#E6DFD3] px-4 py-3.5 flex items-center justify-between text-sm">
            <span className="text-[#5B645E]">موجودی کیف پول اسکن‌پی</span>
            <span className="font-extrabold text-[#0B5D47] tabular-nums">{formatToman(walletBalance)}</span>
          </div>

          <button
            type="button"
            onClick={async () => {
              await signOutUser();
              onClose();
            }}
            className="w-full min-h-[46px] rounded-2xl border border-[#E6DFD3] hover:border-[#B91C1C] text-[#B91C1C] hover:bg-red-50 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>خروج از حساب کاربری</span>
          </button>
        </div>
      </div>
    </div>
  );
}
