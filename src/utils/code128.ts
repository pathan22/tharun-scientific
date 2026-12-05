/**
 * Pure ISO/IEC 15417 Code 128 (Set B) encoder.
 * Encodes printable ASCII characters (0x20 - 0x7E) into bar/space module patterns.
 * Safe for both client SVG preview and server-side pdf-lib vector label generation.
 */

// 107 Code 128 symbol patterns (values 0..105 have 6 alternating bar/space widths = 11 modules; 106 = Stop = 13 modules)
const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_B_VALUE = 104;
const STOP_VALUE = 106;

export interface Code128EncodedBar {
  x: number;
  width: number;
}

export interface Code128EncodingResult {
  valid: boolean;
  normalized: string;
  checksum: number;
  totalModules: number;
  bars: Code128EncodedBar[];
  binary: string;
}

/**
 * Strips/normalizes input to printable ASCII (32..126) accepted by Code 128 Set B.
 */
export function normalizeCode128Input(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^\x20-\x7E]/g, '');
}

export function encodeCode128B(rawValue: string): Code128EncodingResult {
  const normalized = normalizeCode128Input(rawValue);
  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      checksum: 0,
      totalModules: 0,
      bars: [],
      binary: '',
    };
  }

  const values: number[] = [START_B_VALUE];
  let weightedSum = START_B_VALUE;

  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (code < 32 || code > 126) {
      return {
        valid: false,
        normalized: '',
        checksum: 0,
        totalModules: 0,
        bars: [],
        binary: '',
      };
    }
    const symVal = code - 32;
    values.push(symVal);
    weightedSum += symVal * (i + 1);
  }

  const checksum = weightedSum % 103;
  values.push(checksum);
  values.push(STOP_VALUE);

  const bars: Code128EncodedBar[] = [];
  let cursor = 0;
  let binary = '';

  for (const symVal of values) {
    const pattern = CODE128_PATTERNS[symVal];
    if (!pattern) {
      return {
        valid: false,
        normalized: '',
        checksum: 0,
        totalModules: 0,
        bars: [],
        binary: '',
      };
    }
    for (let idx = 0; idx < pattern.length; idx++) {
      const width = Number(pattern[idx]);
      const isBar = idx % 2 === 0;
      binary += (isBar ? '1' : '0').repeat(width);
      if (isBar) {
        bars.push({ x: cursor, width });
      }
      cursor += width;
    }
  }

  return {
    valid: true,
    normalized,
    checksum,
    totalModules: cursor,
    bars,
    binary,
  };
}
