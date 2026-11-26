-- 创建临时隔离桶（未通过 AI 审核前外部不可访问）与公开正式桶
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'parking-images-tmp',
    'parking-images-tmp',
    FALSE,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
  ),
  (
    'parking-images',
    'parking-images',
    TRUE,
    5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']
  )
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 仅允许公开读取已审核通过转存至 parking-images 的图片；
-- 所有上传均通过 Edge Function 签发的单次签名上传 URL 完成，禁止匿名直写。
DROP POLICY IF EXISTS "public_read_approved_parking_images" ON storage.objects;
CREATE POLICY "public_read_approved_parking_images"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'parking-images');
