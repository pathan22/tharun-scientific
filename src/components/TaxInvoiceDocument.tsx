import type { Order, StoreSettings, WebsiteContent } from '../types/store';
import { buildOrderInvoiceData, formatInvoiceMoney } from '../utils/invoice';

interface TaxInvoiceDocumentProps {
  order: Order;
  settings: StoreSettings;
  websiteContent?: Pick<WebsiteContent, 'logoUrl'>;
}

export function TaxInvoiceDocument({ order, settings, websiteContent }: TaxInvoiceDocumentProps) {
  const data = buildOrderInvoiceData(order, settings, websiteContent);
  const totalProductAmount = data.lines.reduce((acc, l) => acc + l.finalAmountInr, 0);

  return (
    <div id="printable-invoice" className="space-y-6 text-[11px] leading-snug text-slate-900 bg-white">
      {/* ======================= PAGE 1 ======================= */}
      <section className="invoice-page-1 bg-white text-slate-900 p-2 sm:p-3">
        {/* Top Title Bar */}
        <div className="relative flex items-center justify-center mb-1.5 min-h-[22px]">
          <h2 className="font-display text-base font-bold tracking-tight text-slate-900">
            {data.documentTitle}
          </h2>
          <span className="absolute right-0 text-[9px] font-semibold uppercase tracking-wide text-slate-600">
            ORIGINAL FOR RECIPIENT
          </span>
        </div>

        {/* Company Header Box */}
        <div className="border border-slate-800 flex items-center gap-4 p-2.5 bg-white">
          <div className="w-16 h-16 shrink-0 flex items-center justify-center">
            {data.seller.logoUrl && (
              <img
                src={data.seller.logoUrl}
                alt={data.seller.businessName}
                className="max-w-full max-h-full object-contain"
              />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-display text-base font-bold text-slate-900 tracking-wide">
              {data.seller.businessName}
            </div>
            <div className="text-[11px] text-slate-800">{data.seller.addressLine}</div>
            <div className="text-[11px] text-slate-800 flex flex-wrap gap-x-4">
              {data.seller.phoneLine && (
                <span>
                  <span className="font-semibold">Phone no.:</span> {data.seller.phoneLine}
                </span>
              )}
              {data.seller.email && (
                <span>
                  <span className="font-semibold">Email:</span> {data.seller.email}
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-900 flex flex-wrap gap-x-5 font-semibold mt-0.5">
              {data.seller.gstin && <span>GSTIN: {data.seller.gstin}</span>}
              {data.seller.stateFormatted && <span>State: {data.seller.stateFormatted}</span>}
            </div>
          </div>
        </div>

        {/* Bill To & Invoice Details */}
        <div className="grid grid-cols-1 sm:grid-cols-12 border-x border-b border-slate-800">
          <div className="sm:col-span-7 sm:border-r border-b sm:border-b-0 border-slate-800">
            <div className="bg-slate-100 border-b border-slate-800 px-2 py-1 font-bold text-[11px]">
              Bill To:
            </div>
            <div className="p-2 space-y-0.5">
              <div className="font-bold text-slate-900">{data.billTo.name}</div>
              {data.billTo.addressLines.map((line, i) => (
                <div key={i} className="text-slate-800">
                  {line}
                </div>
              ))}
              {data.billTo.phone && (
                <div>
                  <span className="font-semibold">Contact No.:</span> {data.billTo.phone}
                </div>
              )}
              {data.billTo.gstin && (
                <div className="font-mono text-[10.5px]">
                  <span className="font-sans font-semibold">GSTIN:</span> {data.billTo.gstin}
                </div>
              )}
              {data.billTo.stateFormatted && (
                <div>
                  <span className="font-semibold">State:</span> {data.billTo.stateFormatted}
                </div>
              )}
            </div>
          </div>

          <div className="sm:col-span-5">
            <div className="bg-slate-100 border-b border-slate-800 px-2 py-1 font-bold text-[11px]">
              Invoice Details:
            </div>
            <div className="p-2 space-y-1">
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Invoice No.:</span>
                <span className="font-mono font-bold text-slate-900">{data.invoiceNumber}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Date:</span>
                <span className="font-mono font-semibold text-slate-900">{data.invoiceDateFormatted}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Place of Supply:</span>
                <span className="font-semibold text-right text-slate-900">
                  {data.placeOfSupplyFormatted}
                </span>
              </div>
              {data.offlinePaymentMode && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">Payment Mode:</span>
                  <span className="font-semibold text-slate-900">{data.offlinePaymentMode}</span>
                </div>
              )}
              {data.poDateFormatted && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">PO Date:</span>
                  <span className="font-mono font-semibold text-slate-900">{data.poDateFormatted}</span>
                </div>
              )}
              {data.poNumber && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">PO No.:</span>
                  <span className="font-mono font-bold text-slate-900">{data.poNumber}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Ship To Box (shown for deliveries or when shipping details exist) */}
        {(!data.isOfflineInvoice || data.shipTo.addressLines.length > 0 || Boolean(data.shipTo.phone)) && (
          <div className="border-x border-b border-slate-800">
            <div className="bg-slate-100 border-b border-slate-800 px-2 py-1 font-bold text-[11px]">
              Ship To:
            </div>
            <div className="p-2 space-y-0.5">
              <div className="font-bold text-slate-900">{data.shipTo.name}</div>
              {data.shipTo.addressLines.length > 0 && (
                <div className="text-slate-800">{data.shipTo.addressLines.join(', ')}</div>
              )}
              {data.shipTo.phone && (
                <div>
                  <span className="font-semibold">Contact No.:</span> {data.shipTo.phone}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Product Line Items Table */}
        <div className="overflow-x-auto border-x border-b border-slate-800">
          <table className="w-full border-collapse text-[10.5px]">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-800 text-slate-900">
                <th className="border-r border-slate-800 px-1.5 py-1.5 text-center w-7">#</th>
                <th className="border-r border-slate-800 px-2 py-1.5 text-left min-w-[155px]">
                  Item name
                </th>
                <th className="border-r border-slate-800 px-1.5 py-1.5 text-center">HSN/SAC</th>
                <th className="border-r border-slate-800 px-1.5 py-1.5 text-center">PAK</th>
                <th className="border-r border-slate-800 px-1.5 py-1.5 text-center">Make</th>
                <th className="border-r border-slate-800 px-1.5 py-1.5 text-center">Quantity</th>
                <th className="border-r border-slate-800 px-1.5 py-1.5 text-right">
                  Price/ Unit(₹)
                </th>
                <th className="border-r border-slate-800 px-1.5 py-1.5 text-right">
                  Discount(₹)
                </th>
                {data.hasTaxApplicable && (
                  <th className="border-r border-slate-800 px-1.5 py-1.5 text-right">GST(₹)</th>
                )}
                <th className="px-1.5 py-1.5 text-right">Amount(₹)</th>
              </tr>
            </thead>
            <tbody>
              {data.lines.map((line) => (
                <tr key={`${line.productId}-${line.srNo}`} className="border-b border-slate-400 align-top">
                  <td className="border-r border-slate-800 px-1.5 py-1.5 text-center font-mono">
                    {line.srNo}
                  </td>
                  <td className="border-r border-slate-800 px-2 py-1.5">
                    <div className="font-semibold text-slate-900">{line.name}</div>
                    {line.sku && line.sku !== '-' && (
                      <div className="text-[9.5px] font-mono text-slate-600">
                        Model No./SKU: {line.sku}
                      </div>
                    )}
                  </td>
                  <td className="border-r border-slate-800 px-1.5 py-1.5 text-center font-mono">
                    {line.hsnCode}
                  </td>
                  <td className="border-r border-slate-800 px-1.5 py-1.5 text-center">
                    {line.packagingSize}
                  </td>
                  <td className="border-r border-slate-800 px-1.5 py-1.5 text-center">
                    {line.brand}
                  </td>
                  <td className="border-r border-slate-800 px-1.5 py-1.5 text-center font-mono font-semibold">
                    {line.quantity}
                  </td>
                  <td className="border-r border-slate-800 px-1.5 py-1.5 text-right font-mono tabular-nums">
                    ₹ {formatInvoiceMoney(line.unitPriceInr)}
                  </td>
                  <td className="border-r border-slate-800 px-1.5 py-1.5 text-right font-mono tabular-nums">
                    <div>₹ {formatInvoiceMoney(line.discountAmountInr)}</div>
                    <div className="text-[9px] text-slate-600">({line.discountPercent}%)</div>
                  </td>
                  {data.hasTaxApplicable && (
                    <td className="border-r border-slate-800 px-1.5 py-1.5 text-right font-mono tabular-nums">
                      <div>₹ {formatInvoiceMoney(line.gstAmountInr)}</div>
                      <div className="text-[9px] text-slate-600">({line.gstRate}%)</div>
                    </td>
                  )}
                  <td className="px-1.5 py-1.5 text-right font-mono tabular-nums font-bold">
                    ₹ {formatInvoiceMoney(line.finalAmountInr)}
                  </td>
                </tr>
              ))}
              <tr className="bg-slate-100 font-bold text-slate-900">
                <td className="border-r border-slate-800 px-1.5 py-1.5" />
                <td className="border-r border-slate-800 px-2 py-1.5">Total</td>
                <td className="border-r border-slate-800 px-1.5 py-1.5" />
                <td className="border-r border-slate-800 px-1.5 py-1.5" />
                <td className="border-r border-slate-800 px-1.5 py-1.5" />
                <td className="border-r border-slate-800 px-1.5 py-1.5 text-center font-mono">
                  {data.totalQuantity}
                </td>
                <td className="border-r border-slate-800 px-1.5 py-1.5" />
                <td className="border-r border-slate-800 px-1.5 py-1.5 text-right font-mono tabular-nums">
                  ₹ {formatInvoiceMoney(data.totalDiscountInr)}
                </td>
                {data.hasTaxApplicable && (
                  <td className="border-r border-slate-800 px-1.5 py-1.5 text-right font-mono tabular-nums">
                    ₹ {formatInvoiceMoney(data.totalTaxInr)}
                  </td>
                )}
                <td className="px-1.5 py-1.5 text-right font-mono tabular-nums">
                  ₹ {formatInvoiceMoney(totalProductAmount)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Bottom Split: Tax Summary (Left) + Totals & Amount in Words (Right) */}
        <div className="grid grid-cols-1 sm:grid-cols-12 border-x border-b border-slate-800">
          {/* Tax Summary (or Invoice Summary when tax is not applicable) */}
          <div className="sm:col-span-7 sm:border-r border-b sm:border-b-0 border-slate-800 flex flex-col">
            {data.hasTaxApplicable ? (
              <>
                <div className="bg-slate-100 border-b border-slate-800 px-2 py-1 font-bold text-[11px]">
                  Tax Summary:{' '}
                  <span className="font-normal text-[10px] text-slate-600">
                    ({data.isInterState ? 'Inter-State · IGST' : 'Intra-State · CGST + SGST'})
                  </span>
                </div>
                <div className="overflow-x-auto flex-1">
                  <table className="w-full border-collapse text-[10px]">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-800 text-slate-900">
                        <th className="border-r border-slate-800 px-1.5 py-1 text-center">HSN/ SAC</th>
                        <th className="border-r border-slate-800 px-1.5 py-1 text-right">
                          Taxable amount (₹)
                        </th>
                        {!data.isInterState ? (
                          <>
                            <th className="border-r border-slate-800 px-1 py-1 text-right">CGST (%)</th>
                            <th className="border-r border-slate-800 px-1.5 py-1 text-right">
                              CGST Amt (₹)
                            </th>
                            <th className="border-r border-slate-800 px-1 py-1 text-right">SGST (%)</th>
                            <th className="border-r border-slate-800 px-1.5 py-1 text-right">
                              SGST Amt (₹)
                            </th>
                          </>
                        ) : (
                          <>
                            <th className="border-r border-slate-800 px-1.5 py-1 text-right">IGST (%)</th>
                            <th className="border-r border-slate-800 px-1.5 py-1 text-right">
                              IGST Amt (₹)
                            </th>
                          </>
                        )}
                        <th className="px-1.5 py-1 text-right">Total Tax (₹)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.taxSummary.map((row) => (
                        <tr
                          key={`${row.hsnCode}-${row.gstRate}`}
                          className="border-b border-slate-400 font-mono tabular-nums"
                        >
                          <td className="border-r border-slate-800 px-1.5 py-1 text-center">
                            {row.hsnCode}
                          </td>
                          <td className="border-r border-slate-800 px-1.5 py-1 text-right">
                            {formatInvoiceMoney(row.taxableAmountInr)}
                          </td>
                          {!data.isInterState ? (
                            <>
                              <td className="border-r border-slate-800 px-1 py-1 text-right">
                                {row.cgstRate}%
                              </td>
                              <td className="border-r border-slate-800 px-1.5 py-1 text-right">
                                {formatInvoiceMoney(row.cgstAmountInr)}
                              </td>
                              <td className="border-r border-slate-800 px-1 py-1 text-right">
                                {row.sgstRate}%
                              </td>
                              <td className="border-r border-slate-800 px-1.5 py-1 text-right">
                                {formatInvoiceMoney(row.sgstAmountInr)}
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="border-r border-slate-800 px-1.5 py-1 text-right">
                                {row.igstRate}%
                              </td>
                              <td className="border-r border-slate-800 px-1.5 py-1 text-right">
                                {formatInvoiceMoney(row.igstAmountInr)}
                              </td>
                            </>
                          )}
                          <td className="px-1.5 py-1 text-right font-bold">
                            {formatInvoiceMoney(row.totalTaxInr)}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-slate-100 font-bold font-mono tabular-nums border-t border-slate-800">
                        <td className="border-r border-slate-800 px-1.5 py-1 text-center">TOTAL</td>
                        <td className="border-r border-slate-800 px-1.5 py-1 text-right">
                          {formatInvoiceMoney(data.taxSummaryTotals.taxableAmountInr)}
                        </td>
                        {!data.isInterState ? (
                          <>
                            <td className="border-r border-slate-800 px-1 py-1" />
                            <td className="border-r border-slate-800 px-1.5 py-1 text-right">
                              {formatInvoiceMoney(data.taxSummaryTotals.cgstAmountInr)}
                            </td>
                            <td className="border-r border-slate-800 px-1 py-1" />
                            <td className="border-r border-slate-800 px-1.5 py-1 text-right">
                              {formatInvoiceMoney(data.taxSummaryTotals.sgstAmountInr)}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="border-r border-slate-800 px-1.5 py-1" />
                            <td className="border-r border-slate-800 px-1.5 py-1 text-right">
                              {formatInvoiceMoney(data.taxSummaryTotals.igstAmountInr)}
                            </td>
                          </>
                        )}
                        <td className="px-1.5 py-1 text-right">
                          {formatInvoiceMoney(data.taxSummaryTotals.totalTaxInr)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <>
                <div className="bg-slate-100 border-b border-slate-800 px-2 py-1 font-bold text-[11px]">
                  Billing &amp; Tax Note:
                </div>
                <div className="p-3 text-[10.5px] text-slate-700 space-y-1 flex-1">
                  <div className="font-semibold text-slate-900">No GST / Tax Applied on This Invoice</div>
                  <p>
                    All line items on this invoice are billed without additional GST charges.
                  </p>
                </div>
              </>
            )}
          </div>

          {/* Right: Totals & Amount in Words */}
          <div className="sm:col-span-5 text-[10.5px]">
            <div className="p-2 space-y-1 border-b border-slate-800">
              <div className="flex justify-between">
                <span>{data.hasTaxApplicable ? 'Subtotal (Taxable)' : 'Subtotal'}</span>
                <span className="font-mono tabular-nums">₹ {formatInvoiceMoney(data.subtotalInr)}</span>
              </div>
              {data.totalDiscountInr > 0 && (
                <div className="flex justify-between text-emerald-800">
                  <span>Discount Applied</span>
                  <span className="font-mono tabular-nums">-₹ {formatInvoiceMoney(data.totalDiscountInr)}</span>
                </div>
              )}
              {(!data.isOfflineInvoice || data.deliveryChargeInr > 0) && (
                <div className="flex justify-between">
                  <span>Delivery Charges</span>
                  <span className="font-mono tabular-nums">
                    {data.isFreeDelivery
                      ? 'Free Delivery'
                      : `₹ ${formatInvoiceMoney(data.deliveryChargeInr)}`}
                  </span>
                </div>
              )}
              {data.hasTaxApplicable && (
                <div className="flex justify-between">
                  <span>GST</span>
                  <span className="font-mono tabular-nums">₹ {formatInvoiceMoney(data.totalTaxInr)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Round Off</span>
                <span className="font-mono tabular-nums">
                  {data.roundOffInr >= 0 ? '+' : '-'}₹{' '}
                  {formatInvoiceMoney(Math.abs(data.roundOffInr))}
                </span>
              </div>
            </div>

            <div className="bg-slate-100 px-2 py-1.5 flex justify-between font-bold text-xs border-b border-slate-800">
              <span>Grand Total</span>
              <span className="font-mono tabular-nums">₹ {formatInvoiceMoney(data.grandTotalInr)}</span>
            </div>

            <div className="p-2 border-b border-slate-800">
              <div className="text-[10px] text-slate-600">Invoice Amount in Words:</div>
              <div className="font-bold text-slate-900 mt-0.5">{data.amountInWords}</div>
            </div>

            <div className="p-2 space-y-1">
              <div className="flex justify-between">
                <span>Received</span>
                <span className="font-mono tabular-nums">
                  ₹ {formatInvoiceMoney(data.receivedAmountInr)}
                </span>
              </div>
              <div className="flex justify-between font-bold">
                <span>Balance</span>
                <span className="font-mono tabular-nums">
                  ₹ {formatInvoiceMoney(data.balanceAmountInr)}
                </span>
              </div>
              {data.youSavedInr > 0 && (
                <div className="flex justify-between text-emerald-800 font-semibold">
                  <span>You Saved</span>
                  <span className="font-mono tabular-nums">
                    ₹ {formatInvoiceMoney(data.youSavedInr)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Terms & Conditions Footer */}
        <div className="border-x border-b border-slate-800">
          <div className="bg-slate-100 border-b border-slate-800 px-2 py-1 font-bold text-[11px]">
            Terms &amp; Conditions:
          </div>
          <div className="p-2 text-[11px] text-slate-800 whitespace-pre-line">
            {data.termsAndConditions}
          </div>
        </div>
      </section>

      {/* ======================= PAGE 2 ======================= */}
      <section className="invoice-page-2 invoice-page-break bg-white text-slate-900 p-2 sm:p-3 border-t-2 border-dashed border-slate-300 print:border-t-0">
        {/* Top Title Bar */}
        <div className="relative flex items-center justify-center mb-1.5 min-h-[22px]">
          <h2 className="font-display text-base font-bold tracking-tight text-slate-900">
            {data.documentTitle}
          </h2>
          <span className="absolute right-0 text-[9px] font-semibold uppercase tracking-wide text-slate-600">
            ORIGINAL FOR RECIPIENT
          </span>
        </div>

        {/* Company Header Box */}
        <div className="border border-slate-800 flex items-center gap-4 p-2.5 bg-white">
          <div className="w-16 h-16 shrink-0 flex items-center justify-center">
            {data.seller.logoUrl && (
              <img
                src={data.seller.logoUrl}
                alt={data.seller.businessName}
                className="max-w-full max-h-full object-contain"
              />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-display text-base font-bold text-slate-900 tracking-wide">
              {data.seller.businessName}
            </div>
            <div className="text-[11px] text-slate-800">{data.seller.addressLine}</div>
            <div className="text-[11px] text-slate-800 flex flex-wrap gap-x-4">
              {data.seller.phoneLine && (
                <span>
                  <span className="font-semibold">Phone no.:</span> {data.seller.phoneLine}
                </span>
              )}
              {data.seller.email && (
                <span>
                  <span className="font-semibold">Email:</span> {data.seller.email}
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-900 flex flex-wrap gap-x-5 font-semibold mt-0.5">
              {data.seller.gstin && <span>GSTIN: {data.seller.gstin}</span>}
              {data.seller.stateFormatted && <span>State: {data.seller.stateFormatted}</span>}
            </div>
          </div>
        </div>

        {/* Two Column Bank Details & Authorized Signatory */}
        <div className="grid grid-cols-1 sm:grid-cols-12 border-x border-b border-slate-800 min-h-[260px]">
          {/* Left: Bank Details & Payment QR */}
          <div className="sm:col-span-6 sm:border-r border-b sm:border-b-0 border-slate-800 flex flex-col">
            <div className="bg-slate-100 border-b border-slate-800 px-2.5 py-1.5 font-bold text-xs">
              Bank Details:
            </div>
            <div className="p-3 flex-1 flex flex-col items-center justify-between gap-3">
              {data.assets.qrUrl ? (
                <div className="flex flex-col items-center gap-1.5">
                  <img
                    src={data.assets.qrUrl}
                    alt="Payment QR Code"
                    className="w-32 h-32 object-contain border border-slate-200 p-1 bg-white"
                  />
                  {data.assets.badgeUrl && (
                    <img
                      src={data.assets.badgeUrl}
                      alt="UPI Scan To Pay"
                      className="h-6 object-contain"
                    />
                  )}
                </div>
              ) : (
                <div className="h-12" />
              )}

              <div className="w-full space-y-1 text-[11px] pt-1">
                <div className="flex gap-2">
                  <span className="text-slate-600 w-24 shrink-0">Name:</span>
                  <span className="font-bold text-slate-900">{data.bankDetails.bankName || '-'}</span>
                </div>
                <div className="flex gap-2">
                  <span className="text-slate-600 w-24 shrink-0">Account No.:</span>
                  <span className="font-mono font-bold text-slate-900">
                    {data.bankDetails.accountNumber || '-'}
                  </span>
                </div>
                <div className="flex gap-2">
                  <span className="text-slate-600 w-24 shrink-0">IFSC Code:</span>
                  <span className="font-mono font-bold text-slate-900">
                    {data.bankDetails.ifscCode || '-'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Stamp & Authorized Signatory */}
          <div className="sm:col-span-6 flex flex-col">
            <div className="bg-slate-100 border-b border-slate-800 px-2.5 py-1.5 font-bold text-xs">
              For {data.seller.businessName}:
            </div>
            <div className="p-4 flex-1 flex flex-col items-center justify-end gap-3">
              <div className="flex items-center justify-center gap-4 min-h-[120px]">
                {data.assets.stampUrl && (
                  <img
                    src={data.assets.stampUrl}
                    alt="Company Stamp"
                    className="max-h-28 w-auto object-contain"
                  />
                )}
                {data.assets.signatureUrl && (
                  <img
                    src={data.assets.signatureUrl}
                    alt="Authorized Signature"
                    className="max-h-20 w-auto object-contain"
                  />
                )}
              </div>
              <div className="font-bold text-xs text-slate-900 pt-2 border-t border-slate-300 w-44 text-center">
                Authorized Signatory
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
