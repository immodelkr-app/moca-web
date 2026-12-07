-- Google Play 자격증명 복원(Restore Credentials): 기기별 복원 키(WebAuthn 공개키) 저장.
-- 서버(/api/restore-key)만 쓰는 RPC이며 app_secrets 'restore_rpc' 비밀값으로 호출자를 확인한다.
-- 비밀값은 이 파일에 넣지 않고 DB(app_secrets)와 Vercel 환경변수(RESTORE_RPC_SECRET)에만 둔다.

CREATE TABLE IF NOT EXISTS public.restore_credentials (
  credential_id TEXT PRIMARY KEY,                 -- base64url
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,                       -- COSE 공개키 base64url
  counter BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS restore_credentials_user_idx ON public.restore_credentials(user_id);
ALTER TABLE public.restore_credentials ENABLE ROW LEVEL SECURITY;  -- 정책 없음 = anon/authenticated 접근 불가
REVOKE ALL ON public.restore_credentials FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public._restore_auth(p_secret TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app_secrets WHERE name = 'restore_rpc' AND value = p_secret) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
END $$;

-- 복원 키 등록 (탈퇴 회원은 거부)
CREATE OR REPLACE FUNCTION public.restore_cred_save(p_secret TEXT, p_user_id UUID, p_credential_id TEXT, p_public_key TEXT, p_counter BIGINT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _restore_auth(p_secret);
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_user_id AND user_type <> 'withdrawn') THEN RETURN false; END IF;
  INSERT INTO restore_credentials(credential_id, user_id, public_key, counter)
  VALUES (p_credential_id, p_user_id, p_public_key, coalesce(p_counter, 0))
  ON CONFLICT (credential_id) DO UPDATE SET user_id = EXCLUDED.user_id, public_key = EXCLUDED.public_key, counter = EXCLUDED.counter;
  RETURN true;
END $$;

-- 복원 로그인 1단계: 검증에 쓸 공개키
CREATE OR REPLACE FUNCTION public.restore_cred_get(p_secret TEXT, p_credential_id TEXT)
RETURNS TABLE(r_user_id UUID, r_public_key TEXT, r_counter BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _restore_auth(p_secret);
  RETURN QUERY SELECT user_id, public_key, counter FROM restore_credentials WHERE credential_id = p_credential_id;
END $$;

-- 복원 로그인 2단계(서명 검증 통과 후): 카운터 갱신 + 로그인용 회원 정보(비번 해시 포함, 일반 로그인 세션과 동일하게 쓰임)
CREATE OR REPLACE FUNCTION public.restore_cred_login(p_secret TEXT, p_credential_id TEXT, p_counter BIGINT)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user users;
BEGIN
  PERFORM _restore_auth(p_secret);
  UPDATE restore_credentials SET counter = coalesce(p_counter, counter), last_used_at = now()
  WHERE credential_id = p_credential_id;
  SELECT u.* INTO v_user FROM users u JOIN restore_credentials c ON c.user_id = u.id
  WHERE c.credential_id = p_credential_id AND u.user_type <> 'withdrawn';
  IF v_user.id IS NULL THEN RETURN NULL; END IF;
  RETURN to_jsonb(v_user);
END $$;

REVOKE ALL ON FUNCTION public._restore_auth(TEXT), public.restore_cred_save(TEXT, UUID, TEXT, TEXT, BIGINT),
  public.restore_cred_get(TEXT, TEXT), public.restore_cred_login(TEXT, TEXT, BIGINT) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_cred_save(TEXT, UUID, TEXT, TEXT, BIGINT),
  public.restore_cred_get(TEXT, TEXT), public.restore_cred_login(TEXT, TEXT, BIGINT) TO anon;

-- 탈퇴(익명화) 시 복원 키도 삭제
CREATE OR REPLACE FUNCTION delete_my_account(p_nickname text, p_hash text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_nick text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM _my_user_ids(p_nickname, p_hash) i WHERE i = p_id) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  SELECT nickname INTO v_nick FROM users WHERE id = p_id;

  UPDATE users SET
    name = '탈퇴회원', phone = '', address = '', address_detail = NULL, email = NULL, reply_email = NULL,
    password_hash = 'withdrawn:' || gen_random_uuid(), user_type = 'withdrawn',
    referral_source = NULL, shoe_size = NULL, career_ad = NULL, career_other = NULL, height = NULL, weight = NULL,
    age = NULL, portfolio_link = NULL, gender = NULL, instagram_id = NULL, is_staff_judge = false,
    marketing_consent = false, grade_expires_at = NULL
  WHERE id = p_id;

  DELETE FROM model_public_profiles WHERE user_id = p_id;
  DELETE FROM model_current_photos WHERE user_id = p_id;
  DELETE FROM user_push_tokens WHERE user_id = p_id;
  DELETE FROM password_reset_otps WHERE user_id = p_id;
  DELETE FROM moca_live_reminder_subscriptions WHERE user_id = p_id;
  DELETE FROM restore_credentials WHERE user_id = p_id;
  DELETE FROM shop_addresses WHERE user_nickname = v_nick;
  DELETE FROM tour_diaries WHERE nickname = v_nick;
  RETURN true;
END $$;
