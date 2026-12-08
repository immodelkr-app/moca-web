-- 신규 모델 가입은 GOLD(2027-12-31 KST까지)로 시작 (업체 계정은 기존대로 SILVER). 만료 시 로그인 때 기존 자동강등 로직이 SILVER로 내림.
-- 되돌리기: 아래 'GOLD' 분기를 지우고 NEW.grade := 'SILVER'; NEW.grade_expires_at := NULL; 로 복구.
CREATE OR REPLACE FUNCTION users_force_safe_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    NEW.is_staff_judge := false;
    NEW.master_user_id := NULL;
    IF NEW.user_type IS NULL OR NEW.user_type NOT IN ('model', 'company') THEN NEW.user_type := 'model'; END IF;
    IF NEW.user_type = 'model' THEN
      NEW.grade := 'GOLD';
      NEW.grade_expires_at := timestamptz '2027-12-31 23:59:59+09'; -- 연장 여부는 운영자가 결정
    ELSE
      NEW.grade := 'SILVER';
      NEW.grade_expires_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;
