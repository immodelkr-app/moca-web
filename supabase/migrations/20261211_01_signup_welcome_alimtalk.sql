-- 회원가입 환영 알림톡 1회 발송 표시 (aligo-send가 service role로만 읽고 씀, anon 권한 부여 불필요)
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS welcome_sent_at timestamptz;
