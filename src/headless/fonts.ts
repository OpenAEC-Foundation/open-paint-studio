// The fonts of the program without a window: Liberation 2.1.5, under the SIL Open Font License 1.1
// (public/licenses/Liberation-OFL.txt). Their letters are as wide as those of Arial, Times New Roman and Courier New. The
// app draws text with the fonts of the computer, so the same text can look slightly different there. The files are the
// ones of the release, packed with gzip; tests/headless.test.ts knows their checksums.
import { gunzipSync } from 'fflate';
import monoBold from './fonts/LiberationMono-Bold.ttf.gz?url';
import mono from './fonts/LiberationMono-Regular.ttf.gz?url';
import sansBold from './fonts/LiberationSans-Bold.ttf.gz?url';
import sans from './fonts/LiberationSans-Regular.ttf.gz?url';
import serifBold from './fonts/LiberationSerif-Bold.ttf.gz?url';
import serif from './fonts/LiberationSerif-Regular.ttf.gz?url';
import { bytesOfDataUrl } from '../../shared/base64.js';
import type { Fonts } from './canvas.js';

const files: Record<string, string> = { 'sans-serif': sans, 'sans-serif bold': sansBold, serif, 'serif bold': serifBold, monospace: mono, 'monospace bold': monoBold };
export const bundledFonts: Fonts = name => gunzipSync(bytesOfDataUrl(files[name]));
