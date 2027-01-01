import React, { useState } from 'react';
import { KeyRound, Loader2, User, UserPlus } from 'lucide-react';
import { BottomSheet } from './BottomSheet';

interface CustomAuthSheetProps {
  open: boolean;
  onClose: () => void;
  onLogin: (username: string, pin: string) => Promise<void>;
  onRegister: (username: string, name: string, pin: string) => Promise<void>;
}

export const CustomAuthSheet: React.FC<CustomAuthSheetProps> = ({
  open,
  onClose,
  onLogin,
  onRegister,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const resetForm = (nextMode: 'login' | 'register', keepCredentials = false) => {
    setMode(nextMode);
    setError(null);
    if (!keepCredentials) {
      setPin('');
    }
  };

  const handlePinChange = (raw: string) => {
    const digitsOnly = raw.replace(/[^0-9]/g, '').slice(0, 4);
    setPin(digitsOnly);
    if (error) setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedId = username.trim();
    const trimmedName = name.trim();

    if (!/^[a-zA-Z0-9가-힣_-]{2,20}$/.test(trimmedId)) {
      setError('아이디는 한글, 영문, 숫자, -, _ 조합 2~20자로 입력해 주세요.');
      return;
    }
    if (mode === 'register' && (trimmedName.length < 1 || trimmedName.length > 20)) {
      setError('이름을 1~20자 이내로 입력해 주세요.');
      return;
    }
    if (!/^[0-9]{4}$/.test(pin)) {
      setError('비밀번호는 숫자 4자리로 입력해 주세요.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'register') {
        await onRegister(trimmedId, trimmedName, pin);
      } else {
        await onLogin(trimmedId, pin);
      }
      setUsername('');
      setName('');
      setPin('');
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : '요청을 처리하지 못했어요. 다시 시도해 주세요.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={mode === 'login' ? '아이디로 로그인' : '간편 회원가입'}
    >
      <div className="space-y-4">
        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#F2F4F6] dark:bg-[#262629]">
          <button
            type="button"
            onClick={() => resetForm('login')}
            className={`h-[40px] rounded-xl text-[13.5px] font-bold flex items-center justify-center gap-1.5 transition-all ${
              mode === 'login'
                ? 'bg-white dark:bg-[#323236] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                : 'text-[#6B7684] dark:text-[#98A2B3]'
            }`}
          >
            <KeyRound className="w-4 h-4" />
            <span>로그인</span>
          </button>
          <button
            type="button"
            onClick={() => resetForm('register')}
            className={`h-[40px] rounded-xl text-[13.5px] font-bold flex items-center justify-center gap-1.5 transition-all ${
              mode === 'register'
                ? 'bg-white dark:bg-[#323236] text-[#191F28] dark:text-[#F2F4F6] shadow-xs'
                : 'text-[#6B7684] dark:text-[#98A2B3]'
            }`}
          >
            <UserPlus className="w-4 h-4" />
            <span>회원가입</span>
          </button>
        </div>

        <p className="text-[13px] text-[#6B7684] dark:text-[#98A2B3]">
          {mode === 'login'
            ? '만들어 둔 아이디와 숫자 4자리 비밀번호로 학교 설정과 할 일을 동기화해요.'
            : '구글 계정 없이도 아이디, 이름, 숫자 4자리 비밀번호만으로 간편하게 가입할 수 있어요.'}
        </p>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label
              htmlFor="custom-auth-id"
              className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1.5"
            >
              아이디
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-[#8B95A1] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="custom-auth-id"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="한글·영문·숫자 2~20자 (예: 민수08)"
                className="w-full h-[48px] pl-10 pr-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[15px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]/30"
              />
            </div>
          </div>

          {mode === 'register' && (
            <div>
              <label
                htmlFor="custom-auth-name"
                className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1] mb-1.5"
              >
                이름 (닉네임)
              </label>
              <input
                id="custom-auth-name"
                type="text"
                autoComplete="name"
                required
                maxLength={20}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="예: 김민수"
                className="w-full h-[48px] px-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[15px] text-[#191F28] dark:text-[#F2F4F6] placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]/30"
              />
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="custom-auth-pin"
                className="block text-[13px] font-semibold text-[#4E5968] dark:text-[#B0B8C1]"
              >
                숫자 4자리 비밀번호
              </label>
              <span className="text-[12px] font-semibold text-[#3182F6] tabular-nums">
                {pin.length} / 4
              </span>
            </div>
            <input
              id="custom-auth-pin"
              type="password"
              inputMode="numeric"
              pattern="[0-9]{4}"
              maxLength={4}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              value={pin}
              onChange={(e) => handlePinChange(e.target.value)}
              placeholder="숫자 4자리 입력"
              className="w-full h-[48px] px-4 rounded-2xl bg-[#F2F4F6] dark:bg-[#2A2A2D] text-[18px] tracking-[0.5em] text-center font-bold text-[#191F28] dark:text-[#F2F4F6] placeholder:tracking-normal placeholder:text-[14px] placeholder:font-normal placeholder:text-[#8B95A1] focus:outline-none focus:ring-2 focus:ring-[#3182F6]/30"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-xl bg-[#FFF0F1] dark:bg-[#321B1D] space-y-1.5"
            >
              <p className="text-[13px] font-semibold text-[#F04452]">{error}</p>
              {mode === 'login' && (
                <button
                  type="button"
                  onClick={() => resetForm('register', true)}
                  className="text-[12.5px] font-bold text-[#3182F6] underline underline-offset-2"
                >
                  처음이신가요? 이 아이디로 바로 회원가입하기
                </button>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || pin.length !== 4}
            className="w-full h-[50px] rounded-2xl bg-[#3182F6] hover:bg-[#1B64DA] disabled:opacity-50 text-white text-[15px] font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{mode === 'login' ? '로그인하고 동기화하기' : '회원가입 완료하기'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="w-full h-[42px] rounded-2xl text-[13.5px] font-semibold text-[#6B7684] dark:text-[#98A2B3] hover:bg-[#F2F4F6] dark:hover:bg-[#262629] transition-colors"
          >
            로그인 없이 이 기기에서 계속 쓰기
          </button>
        </form>
      </div>
    </BottomSheet>
  );
};
