-- 구글 로그인 회원은 비밀번호 해시가 없으므로, 로그인 세션(auth.uid)으로도 Q&A 작성자 본인 확인
CREATE OR REPLACE FUNCTION public._qna_is_owner(p_post_user_id text, p_nickname text, p_password_hash text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid()::text = p_post_user_id THEN RETURN true; END IF;
  IF coalesce(p_nickname, '') = '' OR coalesce(p_password_hash, '') = '' THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM _auth_check(p_nickname, p_password_hash) u
    WHERE u.id::text = p_post_user_id OR u.nickname = p_post_user_id);
END $function$;
