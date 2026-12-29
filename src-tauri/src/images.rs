// Only the outgoing copy is scaled. The cache and all previews keep the original.
use crate::media::{self, MediaStore};
use image::{codecs::jpeg::JpegEncoder, ImageReader, Limits};
use std::io::Cursor;
use tokio::sync::Semaphore;

static RESIZERS: Semaphore = Semaphore::const_new(2);
const ERROR: &str = "Could not resize the attached image.";

impl MediaStore {
    pub(crate) async fn request_image_url(&self, id: &str) -> Result<String, String> {
        let Some(edge) = self.image_size else {
            return self.data_url(id).await;
        };
        let bytes = self.bytes(id).await?;
        let permit = RESIZERS.acquire().await.map_err(|_| ERROR)?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            shrink(&bytes, edge)
        })
        .await
        .map_err(|_| ERROR)?
    }
}

fn shrink(bytes: &[u8], edge: u32) -> Result<String, String> {
    let kind = media::format_of(bytes)?;
    let reader = || ImageReader::with_format(Cursor::new(bytes), kind);
    let (w, h) = reader().into_dimensions().map_err(|_| ERROR)?;
    if w.max(h) <= edge {
        return media::data_url(bytes);
    }
    if w == 0 || h == 0 || u64::from(w) * u64::from(h) > 24_000_000 {
        return Err(ERROR.into());
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(192 * 1024 * 1024);
    let mut decoder = reader();
    decoder.limits(limits);
    let mut decoder = decoder.into_decoder().map_err(|_| ERROR)?;
    use image::ImageDecoder;
    let orientation = decoder.orientation().ok();
    let mut image = image::DynamicImage::from_decoder(decoder)
        .map_err(|_| ERROR)?
        .thumbnail(edge, edge);
    if let Some(orientation) = orientation {
        image.apply_orientation(orientation);
    }
    let mut out = Cursor::new(Vec::new());
    if image.color().has_alpha() {
        image
            .write_to(&mut out, image::ImageFormat::Png)
            .map_err(|_| ERROR)?;
    } else {
        JpegEncoder::new_with_quality(&mut out, 88)
            .encode_image(&image.to_rgb8())
            .map_err(|_| ERROR)?;
    }
    media::data_url(out.get_ref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    #[test]
    fn only_downscale_the_request_copy() {
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(1024, 512)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        let original = bytes.into_inner();
        let small = shrink(&original, 512).unwrap();
        let data = STANDARD.decode(small.split_once(',').unwrap().1).unwrap();
        let img = image::load_from_memory(&data).unwrap();
        assert_eq!((img.width(), img.height()), (512, 256));
        assert_eq!(
            shrink(&original, 1536).unwrap(),
            media::data_url(&original).unwrap()
        );
    }
}
