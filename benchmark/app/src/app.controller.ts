import { Controller, Get, Header, Query, StreamableFile } from '@nestjs/common';
import { PdfService } from '@gboutte/nestjs-pdf';

const SIMPLE_TEMPLATE = `
<html><body style="font-family: sans-serif">
  <h1>Invoice {{id}}</h1>
  <p>Customer: {{customer}}</p>
  <p>Total: {{total}} €</p>
</body></html>`;

// ~40 pages of tables, no external resources (no network during the benchmark)
const HEAVY_TEMPLATE = `
<html><head><style>
  body { font-family: sans-serif; font-size: 11px }
  table { border-collapse: collapse; width: 100% }
  td, th { border: 1px solid #999; padding: 2px 4px }
  tr:nth-child(even) { background: #eee }
</style></head><body>
  <h1>Report {{id}}</h1>
  <table>
    <tr><th>#</th><th>Label</th><th>Qty</th><th>Price</th><th>Total</th></tr>
    {{#each rows}}
    <tr><td>{{this.i}}</td><td>{{this.label}}</td><td>{{this.qty}}</td><td>{{this.price}}</td><td>{{this.total}}</td></tr>
    {{/each}}
  </table>
</body></html>`;

const HEAVY_ROWS = Array.from({ length: 2000 }, (_, i) => ({
  i,
  label: `Product number ${i} with a reasonably long label`,
  qty: (i % 7) + 1,
  price: ((i * 37) % 1000) / 10,
  total: (((i % 7) + 1) * ((i * 37) % 1000)) / 10,
}));

@Controller()
export class AppController {
  constructor(private readonly pdfService: PdfService) {}

  @Get('health')
  health() {
    return 'ok';
  }

  @Get('pdf')
  @Header('Content-Type', 'application/pdf')
  async pdf(@Query('scenario') scenario = 'simple') {
    const pdf =
      scenario === 'heavy'
        ? await this.pdfService.generatePdfFromTemplateString(HEAVY_TEMPLATE, {
            id: Date.now(),
            rows: HEAVY_ROWS,
          })
        : await this.pdfService.generatePdfFromTemplateString(SIMPLE_TEMPLATE, {
            id: Date.now(),
            customer: 'ACME',
            total: 123.45,
          });
    return new StreamableFile(pdf);
  }
}
