export const SUPPORTED_AUDIO_FORMATS = ['M4A', 'WAV', 'FLAC', 'MP3', 'OGG', 'AIFF'] as const
export type SupportedAudioFormat = typeof SUPPORTED_AUDIO_FORMATS[number]
export const MAX_AUDIO_FILE_BYTES = 50 * 1024 * 1024

const extensionFormats: Record<string, SupportedAudioFormat> = {
  '.m4a': 'M4A', '.wav': 'WAV', '.wave': 'WAV', '.flac': 'FLAC', '.mp3': 'MP3', '.ogg': 'OGG', '.aiff': 'AIFF', '.aif': 'AIFF',
}

/** Browser-side extension check mirrors the backend's accepted filename suffixes; server decoding remains authoritative. */
export function getAudioFormat(file: Pick<File, 'name'>): SupportedAudioFormat | null {
  const extension = file.name.match(/\.[^.]+$/)?.[0]?.toLowerCase()
  return extension ? extensionFormats[extension] ?? null : null
}
