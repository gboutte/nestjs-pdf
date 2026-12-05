import { Module } from '@nestjs/common';
import { PdfModule } from '@gboutte/nestjs-pdf';
import * as fs from 'fs';
import * as path from 'path';
import { AppController } from './app.controller';

/**
 * The benchmark app is configured through env vars so the same image can
 * run every scenario:
 *  - BENCH_BROWSER   puppeteer browser name (chromium, chrome, chrome-headless-shell)
 *  - BENCH_HEADLESS  "true" | "shell"
 *  - BENCH_PDF_ERROR "true" to make every page.pdf() call fail (leak check)
 *
 * The browser is installed at image build time with the lib CLI (--lock true).
 * We read the lock file here and pass the build id explicitly so that the
 * app never resolves/downloads another version at runtime.
 */
const browser = (process.env.BENCH_BROWSER ?? 'chromium') as any;
const lockFile = path.resolve('.cache/puppeteer-browser', `${browser}.lock`);
const buildId: string | undefined = fs.existsSync(lockFile)
  ? JSON.parse(fs.readFileSync(lockFile, 'utf8')).buildId
  : undefined;

const headlessEnv = process.env.BENCH_HEADLESS ?? 'true';
const headless = headlessEnv === 'shell' ? 'shell' : headlessEnv === 'true';

@Module({
  imports: [
    PdfModule.forRoot({
      browser,
      buildId,
      headless,
      useLockedBrowser: true,
      hbsOptions: {},
      // A page range beyond the document length makes Chrome throw in page.pdf()
      pdfOptions:
        process.env.BENCH_PDF_ERROR === 'true'
          ? { format: 'A4', pageRanges: '900-901' }
          : { format: 'A4' },
    }),
  ],
  controllers: [AppController],
})
export class AppModule {}
