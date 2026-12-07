-- 회원 탈퇴(익명화): 결제·신청 기록은 법정 보관을 위해 남기고 개인정보만 지운다.
-- 닉네임은 유지: 여러 테이블이 닉네임으로 연결돼 있어, 비우면 같은 닉네임 재가입자가 기록을 이어받는다.
-- 비밀번호 해시를 무작위로 바꿔 비번·지문 로그인 모두 차단(지문도 login_user 해시 비교). 통합포인트(im-core-auth)는 그대로.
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

  -- 공개 프로필·사진·개인 기록·연락 수단 삭제 (결제/신청/주문 기록은 보관)
  DELETE FROM model_public_profiles WHERE user_id = p_id;
  DELETE FROM model_current_photos WHERE user_id = p_id;
  DELETE FROM user_push_tokens WHERE user_id = p_id;
  DELETE FROM password_reset_otps WHERE user_id = p_id;
  DELETE FROM moca_live_reminder_subscriptions WHERE user_id = p_id;
  DELETE FROM shop_addresses WHERE user_nickname = v_nick;
  DELETE FROM tour_diaries WHERE nickname = v_nick;
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION delete_my_account(text, text, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION delete_my_account(text, text, uuid) TO anon, authenticated;
