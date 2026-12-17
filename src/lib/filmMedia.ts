export const AVC_MP4_VIDEO_TYPE = 'video/mp4; codecs="avc1"';
export const VP9_WEBM_VIDEO_TYPE = 'video/webm; codecs="vp9"';

export function chooseFilmSource(video: HTMLVideoElement, mp4Src: string, webmSrc?: string): string {
  return webmSrc && !video.canPlayType(AVC_MP4_VIDEO_TYPE) && video.canPlayType(VP9_WEBM_VIDEO_TYPE)
    ? webmSrc
    : mp4Src;
}

/** Switch an advertised MP4 source to its WebM variant after a media decode failure. */
export function switchToWebmAfterMediaError(
  video: HTMLVideoElement,
  mp4Src: string,
  webmSrc?: string,
): boolean {
  const errorCode = video.error?.code;
  const isDecodeFailure = errorCode === 3 || errorCode === 4;
  if (
    !isDecodeFailure ||
    !webmSrc ||
    video.dataset.activeSrc !== mp4Src ||
    !video.canPlayType(VP9_WEBM_VIDEO_TYPE)
  ) {
    return false;
  }

  video.dataset.activeSrc = webmSrc;
  video.src = webmSrc;
  video.load();
  return true;
}
