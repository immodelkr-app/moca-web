-- AI 비서 공지 조회 (read 권한). 최신순 p_limit개(1~50), 앱 공지 상세 링크 포함.
CREATE OR REPLACE FUNCTION agent_announcements(p_key text, p_limit int DEFAULT 10) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _agent_assert(p_key, 'read');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'title', title, 'content', content, 'image_url', image_url, 'link_url', link_url,
      'app_link', 'https://immoca.kr/home/message?id=' || id, 'created_at', created_at) ORDER BY created_at DESC), '[]')
    FROM (SELECT * FROM moca_announcements ORDER BY created_at DESC
          LIMIT least(greatest(coalesce(p_limit, 10), 1), 50)) a);
END $$;
REVOKE ALL ON FUNCTION agent_announcements(text, int) FROM public;
GRANT EXECUTE ON FUNCTION agent_announcements(text, int) TO anon, authenticated;
