// Fonts of the store brain: an editorial serif for names and figures,
// a quiet Hebrew sans for reading, a mono for labels and tabular numbers.
import { Frank_Ruhl_Libre, IBM_Plex_Sans_Hebrew, IBM_Plex_Mono } from 'next/font/google';

const display = Frank_Ruhl_Libre({ subsets: ['hebrew', 'latin'], weight: ['500', '700', '900'], variable: '--sb-display', display: 'swap' });
const body = IBM_Plex_Sans_Hebrew({ subsets: ['hebrew', 'latin'], weight: ['300', '400', '500', '600'], variable: '--sb-body', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--sb-mono', display: 'swap' });

export const fontVars = `${display.variable} ${body.variable} ${mono.variable}`;
