// Phase B (audit 48 §2.1–2.4): day-end closing, expenses, supplier payable
// book, udharo book. Pure helpers + defensive response normalizers — the
// backend for expenses/payable/udharo/day-summary is built in parallel, so
// every shape here accepts the contract fields AND the shapes that already
// exist in the tree (shifts.js: openingFloat/closingCounted/variance/
// salesByMethod; customers.js: totalDue + POST /:id/settle-due).
//
// i18n: pages call tt() (components/phaseB/shared.tsx), which prefers the
// real locale dictionaries and falls back to PHASE_B_STRINGS below until the
// integrator adds these keys to lib/locales/{en,ne,es}.ts. Keys + text are
// listed in the Phase B report; keep this table as the source until then.

export type PhaseBLanguage = "en" | "ne" | "es";

const en = {
  "nav.dayEnd": "Day-end",
  "nav.expenses": "Expenses",
  "nav.suppliersPayable": "Supplier dues",
  "nav.udharo": "Udharo book",
  "phaseB.search": "Search by name or phone",
  "phaseB.cancel": "Cancel",
  "phaseB.save": "Save",
  "phaseB.amount": "Amount (Rs.)",
  "phaseB.note": "Note (optional)",
  "phaseB.date": "Date",
  "phaseB.total": "Total",
  "phaseB.recordPayment": "Record payment",
  "phaseB.paymentRecorded": "Payment recorded for {name}",
  "phaseB.paymentFailed": "Could not record the payment — try again",
  "phaseB.errAmountPositive": "Enter an amount more than 0",
  "phaseB.errAmountTooMuch": "Amount is more than the due amount",
  "phaseB.name": "Name",
  "phaseB.phone": "Phone",
  "phaseB.due": "Due",
  "phaseB.actions": "Actions",
  "dayEnd.title": "Day-end closing",
  "dayEnd.subtitle": "Count today's cash and check it against the sales. दिनको अन्तमा नगद गन्नुहोस्।",
  "dayEnd.noShift": "No shift is open",
  "dayEnd.noShiftHint": "Open a shift with the cash already in the drawer (opening cash), then sell as usual. Close it here at night.",
  "dayEnd.openingCash": "Opening cash in drawer (Rs.)",
  "dayEnd.openingCashHint": "Count the cash in the drawer now and type it. Enter opens the shift.",
  "dayEnd.openShift": "Open shift",
  "dayEnd.shiftOpened": "Shift opened",
  "dayEnd.shiftOpenSince": "Shift open since {time}",
  "dayEnd.openedBy": "Opened by {name}",
  "dayEnd.todaySummary": "Today's summary",
  "dayEnd.salesTotal": "Total sales today",
  "dayEnd.invoiceCount": "Bills today",
  "dayEnd.expensesTotal": "Expenses today",
  "dayEnd.breakdown": "How customers paid",
  "dayEnd.cash": "Cash",
  "dayEnd.esewa": "eSewa",
  "dayEnd.fonepay": "FonePay",
  "dayEnd.qr": "QR / bank",
  "dayEnd.card": "Card",
  "dayEnd.splitCash": "Split (cash part)",
  "dayEnd.expectedCash": "Cash that should be in the drawer",
  "dayEnd.countedCash": "Counted cash (Rs.)",
  "dayEnd.countedHint": "Count all the cash in the drawer and type it here. It auto-saves while you type.",
  "dayEnd.draftSaved": "Counted cash auto-saved on this device",
  "dayEnd.difference": "Difference",
  "dayEnd.diffExact": "Perfect — counted cash matches exactly. मिल्यो!",
  "dayEnd.diffShort": "Cash is short by {amount}. गन्दा कम भयो — फेरि गन्नुहोस्।",
  "dayEnd.diffOver": "Cash is extra by {amount}. गन्दा बढी भयो।",
  "dayEnd.closeNote": "Note about the difference (optional)",
  "dayEnd.closeShift": "Close shift / finish day",
  "dayEnd.confirmClose": "Close the shift with counted cash {amount}? This finishes today's closing.",
  "dayEnd.shiftClosed": "Shift closed. Day finished — राम्रो काम!",
  "dayEnd.printSummary": "Print summary",
  "dayEnd.shareWhatsApp": "Share on WhatsApp",
  "dayEnd.history": "Past closings",
  "dayEnd.historyEmpty": "No past closings yet.",
  "dayEnd.colDate": "Date",
  "dayEnd.colOpening": "Opening",
  "dayEnd.colExpected": "Expected",
  "dayEnd.colCounted": "Counted",
  "dayEnd.colDifference": "Difference",
  "dayEnd.stillOpen": "Still open",
  "expenses.title": "Expenses",
  "expenses.subtitle": "Daily shop costs — rent, tea, transport. खर्च लेख्नुहोस्, नाफा सही देखिन्छ।",
  "expenses.category": "What was it for?",
  "expenses.cat.rent": "Rent (bhada)",
  "expenses.cat.tea": "Tea / snacks (chiya)",
  "expenses.cat.transport": "Transport",
  "expenses.cat.electricity": "Electricity (bijuli)",
  "expenses.cat.salary": "Salary (talab)",
  "expenses.cat.packaging": "Packaging / bags",
  "expenses.cat.other": "Other",
  "expenses.addExpense": "Add expense",
  "expenses.saveExpense": "Save expense (Enter)",
  "expenses.updateExpense": "Update expense",
  "expenses.saved": "Expense saved",
  "expenses.updated": "Expense updated",
  "expenses.deleted": "Expense deleted",
  "expenses.saveFailed": "Could not save the expense — try again",
  "expenses.errDate": "Choose a date",
  "expenses.from": "From",
  "expenses.to": "To",
  "expenses.today": "Today",
  "expenses.listTitle": "Expenses in this period",
  "expenses.rangeSummary": "Summary for this period",
  "expenses.empty": "No expenses in this period yet.",
  "expenses.edit": "Edit",
  "expenses.delete": "Delete",
  "expenses.confirmDelete": "Delete this {category} expense of {amount}?",
  "expenses.adminOnlyHint": "Only admin can edit or delete an expense.",
  "suppliers.title": "Supplier dues (payable book)",
  "suppliers.subtitle": "How much we still have to pay each supplier. कति तिर्न बाँकी छ, यहाँ हेर्नुहोस्।",
  "suppliers.totalDue": "Total to pay suppliers",
  "suppliers.purchased": "Total purchased",
  "suppliers.paid": "Paid so far",
  "suppliers.searchPlaceholder": "Search supplier name or phone",
  "suppliers.empty": "No suppliers with dues. सबै तिरिसकियो!",
  "suppliers.paymentHistory": "Payment history",
  "suppliers.historyEmpty": "No payments recorded yet.",
  "suppliers.payTitle": "Pay {name}",
  "suppliers.owesPre": "We still have to pay: ",
  "udharo.title": "Udharo book",
  "udharo.subtitle": "Customers who took goods on credit. कसले कति उधारो तिर्न बाँकी छ।",
  "udharo.totalUdharo": "Total udharo to collect",
  "udharo.customersCount": "{count} customers owe money",
  "udharo.searchPlaceholder": "Search customer name or phone",
  "udharo.empty": "No udharo pending. सबैले तिरिसके!",
  "udharo.sortOldest": "Oldest first",
  "udharo.sortLargest": "Largest first",
  "udharo.agingDays": "{days} days old",
  "udharo.agingUnknown": "Date unknown",
  "udharo.payTitle": "Payment from {name}",
  "udharo.owesPre": "Udharo still to pay: ",
  "udharo.whatsapp": "WhatsApp reminder",
  "udharo.viber": "Viber reminder",
  "udharo.reminderHint": "Reminder only opens the app with the message ready — nothing is sent until you press send.",
} as const;

export type PhaseBKey = keyof typeof en;

const ne: Record<PhaseBKey, string> = {
  "nav.dayEnd": "दिनको हिसाब",
  "nav.expenses": "खर्च",
  "nav.suppliersPayable": "सप्लायरलाई तिर्न बाँकी",
  "nav.udharo": "उधारो खाता",
  "phaseB.search": "नाम वा फोनले खोज्नुहोस्",
  "phaseB.cancel": "रद्द गर्नुहोस्",
  "phaseB.save": "सेभ गर्नुहोस्",
  "phaseB.amount": "रकम (रु.)",
  "phaseB.note": "नोट (चाहिएमा मात्र)",
  "phaseB.date": "मिति",
  "phaseB.total": "जम्मा",
  "phaseB.recordPayment": "भुक्तानी लेख्नुहोस्",
  "phaseB.paymentRecorded": "{name} को भुक्तानी लेखियो",
  "phaseB.paymentFailed": "भुक्तानी लेख्न सकिएन — फेरि प्रयास गर्नुहोस्",
  "phaseB.errAmountPositive": "० भन्दा बढी रकम लेख्नुहोस्",
  "phaseB.errAmountTooMuch": "रकम बाँकी रकमभन्दा बढी भयो",
  "phaseB.name": "नाम",
  "phaseB.phone": "फोन",
  "phaseB.due": "बाँकी",
  "phaseB.actions": "कामहरू",
  "dayEnd.title": "दिनको अन्तिम हिसाब",
  "dayEnd.subtitle": "आजको नगद गन्नुहोस् र बिक्रीसँग मिलाउनुहोस्।",
  "dayEnd.noShift": "अहिले कुनै सिफ्ट खुलेको छैन",
  "dayEnd.noShiftHint": "दराजमा भएको नगद (सुरुवाती नगद) लेखेर सिफ्ट खोल्नुहोस्, त्यसपछि सामान्य बिक्री गर्नुहोस्। राति यहाँ बन्द गर्नुहोस्।",
  "dayEnd.openingCash": "दराजमा सुरुवाती नगद (रु.)",
  "dayEnd.openingCashHint": "अहिले दराजको नगद गनेर लेख्नुहोस्। Enter थिचे सिफ्ट खुल्छ।",
  "dayEnd.openShift": "सिफ्ट खोल्नुहोस्",
  "dayEnd.shiftOpened": "सिफ्ट खुल्यो",
  "dayEnd.shiftOpenSince": "{time} देखि सिफ्ट खुलेको छ",
  "dayEnd.openedBy": "{name} ले खोलेको",
  "dayEnd.todaySummary": "आजको सारांश",
  "dayEnd.salesTotal": "आजको जम्मा बिक्री",
  "dayEnd.invoiceCount": "आजका बिलहरू",
  "dayEnd.expensesTotal": "आजको खर्च",
  "dayEnd.breakdown": "ग्राहकले कसरी तिरे",
  "dayEnd.cash": "नगद",
  "dayEnd.esewa": "eSewa",
  "dayEnd.fonepay": "FonePay",
  "dayEnd.qr": "QR / बैंक",
  "dayEnd.card": "कार्ड",
  "dayEnd.splitCash": "मिसाएर तिरेको (नगद भाग)",
  "dayEnd.expectedCash": "दराजमा हुनुपर्ने नगद",
  "dayEnd.countedCash": "गनेको नगद (रु.)",
  "dayEnd.countedHint": "दराजको सबै नगद गनेर यहाँ लेख्नुहोस्। लेख्दै गर्दा आफैँ सेभ हुन्छ।",
  "dayEnd.draftSaved": "गनेको नगद यो डिभाइसमा आफैँ सेभ भयो",
  "dayEnd.difference": "फरक",
  "dayEnd.diffExact": "ठ्याक्कै मिल्यो — गनेको नगद सही छ!",
  "dayEnd.diffShort": "नगद {amount} कम भयो। फेरि गन्नुहोस्।",
  "dayEnd.diffOver": "नगद {amount} बढी भयो।",
  "dayEnd.closeNote": "फरकबारे नोट (चाहिएमा मात्र)",
  "dayEnd.closeShift": "सिफ्ट बन्द गर्नुहोस् / दिन सकियो",
  "dayEnd.confirmClose": "गनेको नगद {amount} राखेर सिफ्ट बन्द गर्ने? यसले आजको हिसाब सकिन्छ।",
  "dayEnd.shiftClosed": "सिफ्ट बन्द भयो। दिन सकियो — राम्रो काम!",
  "dayEnd.printSummary": "सारांश छाप्नुहोस्",
  "dayEnd.shareWhatsApp": "WhatsApp मा पठाउनुहोस्",
  "dayEnd.history": "पहिलेका हिसाबहरू",
  "dayEnd.historyEmpty": "अहिलेसम्म कुनै हिसाब छैन।",
  "dayEnd.colDate": "मिति",
  "dayEnd.colOpening": "सुरुवाती",
  "dayEnd.colExpected": "हुनुपर्ने",
  "dayEnd.colCounted": "गनेको",
  "dayEnd.colDifference": "फरक",
  "dayEnd.stillOpen": "अझै खुलेको",
  "expenses.title": "खर्च",
  "expenses.subtitle": "पसलको दैनिक खर्च — भाडा, चिया, यातायात। खर्च लेखे नाफा सही देखिन्छ।",
  "expenses.category": "केका लागि खर्च भयो?",
  "expenses.cat.rent": "भाडा (bhada)",
  "expenses.cat.tea": "चिया / खाजा",
  "expenses.cat.transport": "यातायात",
  "expenses.cat.electricity": "बिजुली",
  "expenses.cat.salary": "तलब",
  "expenses.cat.packaging": "प्याकिङ / झोला",
  "expenses.cat.other": "अन्य",
  "expenses.addExpense": "खर्च थप्नुहोस्",
  "expenses.saveExpense": "खर्च सेभ गर्नुहोस् (Enter)",
  "expenses.updateExpense": "खर्च सच्याउनुहोस्",
  "expenses.saved": "खर्च सेभ भयो",
  "expenses.updated": "खर्च सच्याइयो",
  "expenses.deleted": "खर्च मेटाइयो",
  "expenses.saveFailed": "खर्च सेभ गर्न सकिएन — फेरि प्रयास गर्नुहोस्",
  "expenses.errDate": "मिति छान्नुहोस्",
  "expenses.from": "देखि",
  "expenses.to": "सम्म",
  "expenses.today": "आज",
  "expenses.listTitle": "यो अवधिका खर्चहरू",
  "expenses.rangeSummary": "यो अवधिको सारांश",
  "expenses.empty": "यो अवधिमा अहिलेसम्म खर्च छैन।",
  "expenses.edit": "सच्याउनुहोस्",
  "expenses.delete": "मेटाउनुहोस्",
  "expenses.confirmDelete": "{category} को {amount} खर्च मेटाउने?",
  "expenses.adminOnlyHint": "खर्च सच्याउने वा मेटाउने काम admin ले मात्र गर्न सक्छ।",
  "suppliers.title": "सप्लायरलाई तिर्न बाँकी (खाता)",
  "suppliers.subtitle": "कुन सप्लायरलाई कति तिर्न बाँकी छ, यहाँ हेर्नुहोस्।",
  "suppliers.totalDue": "सप्लायरलाई जम्मा तिर्न बाँकी",
  "suppliers.purchased": "जम्मा किनिएको",
  "suppliers.paid": "अहिलेसम्म तिरिएको",
  "suppliers.searchPlaceholder": "सप्लायरको नाम वा फोन खोज्नुहोस्",
  "suppliers.empty": "तिर्न बाँकी भएको सप्लायर छैन। सबै तिरिसकियो!",
  "suppliers.paymentHistory": "भुक्तानी इतिहास",
  "suppliers.historyEmpty": "अहिलेसम्म भुक्तानी लेखिएको छैन।",
  "suppliers.payTitle": "{name} लाई तिर्नुहोस्",
  "suppliers.owesPre": "अझै तिर्न बाँकी: ",
  "udharo.title": "उधारो खाता",
  "udharo.subtitle": "उधारोमा सामान लगेका ग्राहकहरू। कसले कति तिर्न बाँकी छ।",
  "udharo.totalUdharo": "उठाउन बाँकी जम्मा उधारो",
  "udharo.customersCount": "{count} जना ग्राहकले तिर्न बाँकी छ",
  "udharo.searchPlaceholder": "ग्राहकको नाम वा फोन खोज्नुहोस्",
  "udharo.empty": "उधारो बाँकी छैन। सबैले तिरिसके!",
  "udharo.sortOldest": "पुरानो पहिले",
  "udharo.sortLargest": "ठूलो रकम पहिले",
  "udharo.agingDays": "{days} दिन पुरानो",
  "udharo.agingUnknown": "मिति थाहा छैन",
  "udharo.payTitle": "{name} बाट भुक्तानी",
  "udharo.owesPre": "तिर्न बाँकी उधारो: ",
  "udharo.whatsapp": "WhatsApp सम्झना",
  "udharo.viber": "Viber सम्झना",
  "udharo.reminderHint": "सम्झनाले एपमा सन्देश तयार गरेर मात्र खोल्छ — तपाईंले पठाउने बटन नथिचेसम्म केही जाँदैन।",
};

const es: Record<PhaseBKey, string> = {
  "nav.dayEnd": "Cierre del día",
  "nav.expenses": "Gastos",
  "nav.suppliersPayable": "Deudas a proveedores",
  "nav.udharo": "Libro de fiado",
  "phaseB.search": "Buscar por nombre o teléfono",
  "phaseB.cancel": "Cancelar",
  "phaseB.save": "Guardar",
  "phaseB.amount": "Importe (Rs.)",
  "phaseB.note": "Nota (opcional)",
  "phaseB.date": "Fecha",
  "phaseB.total": "Total",
  "phaseB.recordPayment": "Registrar pago",
  "phaseB.paymentRecorded": "Pago registrado para {name}",
  "phaseB.paymentFailed": "No se pudo registrar el pago — inténtelo de nuevo",
  "phaseB.errAmountPositive": "Ingrese un importe mayor que 0",
  "phaseB.errAmountTooMuch": "El importe supera la deuda",
  "phaseB.name": "Nombre",
  "phaseB.phone": "Teléfono",
  "phaseB.due": "Deuda",
  "phaseB.actions": "Acciones",
  "dayEnd.title": "Cierre del día",
  "dayEnd.subtitle": "Cuente el efectivo de hoy y compárelo con las ventas.",
  "dayEnd.noShift": "No hay turno abierto",
  "dayEnd.noShiftHint": "Abra un turno con el efectivo ya en caja (efectivo inicial) y venda como siempre. Ciérrelo aquí por la noche.",
  "dayEnd.openingCash": "Efectivo inicial en caja (Rs.)",
  "dayEnd.openingCashHint": "Cuente el efectivo en caja ahora y escríbalo. Enter abre el turno.",
  "dayEnd.openShift": "Abrir turno",
  "dayEnd.shiftOpened": "Turno abierto",
  "dayEnd.shiftOpenSince": "Turno abierto desde {time}",
  "dayEnd.openedBy": "Abierto por {name}",
  "dayEnd.todaySummary": "Resumen de hoy",
  "dayEnd.salesTotal": "Ventas totales de hoy",
  "dayEnd.invoiceCount": "Facturas de hoy",
  "dayEnd.expensesTotal": "Gastos de hoy",
  "dayEnd.breakdown": "Cómo pagaron los clientes",
  "dayEnd.cash": "Efectivo",
  "dayEnd.esewa": "eSewa",
  "dayEnd.fonepay": "FonePay",
  "dayEnd.qr": "QR / banco",
  "dayEnd.card": "Tarjeta",
  "dayEnd.splitCash": "Dividido (parte en efectivo)",
  "dayEnd.expectedCash": "Efectivo que debería haber en caja",
  "dayEnd.countedCash": "Efectivo contado (Rs.)",
  "dayEnd.countedHint": "Cuente todo el efectivo de la caja y escríbalo aquí. Se guarda solo mientras escribe.",
  "dayEnd.draftSaved": "Efectivo contado guardado en este dispositivo",
  "dayEnd.difference": "Diferencia",
  "dayEnd.diffExact": "Perfecto — el efectivo contado coincide exactamente.",
  "dayEnd.diffShort": "Faltan {amount} en efectivo. Vuelva a contar.",
  "dayEnd.diffOver": "Sobran {amount} en efectivo.",
  "dayEnd.closeNote": "Nota sobre la diferencia (opcional)",
  "dayEnd.closeShift": "Cerrar turno / terminar el día",
  "dayEnd.confirmClose": "¿Cerrar el turno con efectivo contado {amount}? Esto termina el cierre de hoy.",
  "dayEnd.shiftClosed": "Turno cerrado. Día terminado.",
  "dayEnd.printSummary": "Imprimir resumen",
  "dayEnd.shareWhatsApp": "Compartir en WhatsApp",
  "dayEnd.history": "Cierres anteriores",
  "dayEnd.historyEmpty": "Aún no hay cierres anteriores.",
  "dayEnd.colDate": "Fecha",
  "dayEnd.colOpening": "Inicial",
  "dayEnd.colExpected": "Esperado",
  "dayEnd.colCounted": "Contado",
  "dayEnd.colDifference": "Diferencia",
  "dayEnd.stillOpen": "Aún abierto",
  "expenses.title": "Gastos",
  "expenses.subtitle": "Gastos diarios de la tienda — alquiler, té, transporte.",
  "expenses.category": "¿Para qué fue?",
  "expenses.cat.rent": "Alquiler",
  "expenses.cat.tea": "Té / snacks",
  "expenses.cat.transport": "Transporte",
  "expenses.cat.electricity": "Electricidad",
  "expenses.cat.salary": "Salario",
  "expenses.cat.packaging": "Empaque / bolsas",
  "expenses.cat.other": "Otro",
  "expenses.addExpense": "Añadir gasto",
  "expenses.saveExpense": "Guardar gasto (Enter)",
  "expenses.updateExpense": "Actualizar gasto",
  "expenses.saved": "Gasto guardado",
  "expenses.updated": "Gasto actualizado",
  "expenses.deleted": "Gasto eliminado",
  "expenses.saveFailed": "No se pudo guardar el gasto — inténtelo de nuevo",
  "expenses.errDate": "Elija una fecha",
  "expenses.from": "Desde",
  "expenses.to": "Hasta",
  "expenses.today": "Hoy",
  "expenses.listTitle": "Gastos en este período",
  "expenses.rangeSummary": "Resumen de este período",
  "expenses.empty": "Aún no hay gastos en este período.",
  "expenses.edit": "Editar",
  "expenses.delete": "Eliminar",
  "expenses.confirmDelete": "¿Eliminar este gasto de {category} de {amount}?",
  "expenses.adminOnlyHint": "Solo el administrador puede editar o eliminar un gasto.",
  "suppliers.title": "Deudas a proveedores",
  "suppliers.subtitle": "Cuánto debemos aún a cada proveedor.",
  "suppliers.totalDue": "Total a pagar a proveedores",
  "suppliers.purchased": "Total comprado",
  "suppliers.paid": "Pagado hasta ahora",
  "suppliers.searchPlaceholder": "Buscar proveedor por nombre o teléfono",
  "suppliers.empty": "Sin proveedores con deuda.",
  "suppliers.paymentHistory": "Historial de pagos",
  "suppliers.historyEmpty": "Aún no hay pagos registrados.",
  "suppliers.payTitle": "Pagar a {name}",
  "suppliers.owesPre": "Aún debemos pagar: ",
  "udharo.title": "Libro de fiado",
  "udharo.subtitle": "Clientes que llevaron mercancía a crédito.",
  "udharo.totalUdharo": "Fiado total por cobrar",
  "udharo.customersCount": "{count} clientes deben dinero",
  "udharo.searchPlaceholder": "Buscar cliente por nombre o teléfono",
  "udharo.empty": "No hay fiado pendiente.",
  "udharo.sortOldest": "Más antiguo primero",
  "udharo.sortLargest": "Mayor primero",
  "udharo.agingDays": "{days} días",
  "udharo.agingUnknown": "Fecha desconocida",
  "udharo.payTitle": "Pago de {name}",
  "udharo.owesPre": "Fiado aún por pagar: ",
  "udharo.whatsapp": "Recordatorio WhatsApp",
  "udharo.viber": "Recordatorio Viber",
  "udharo.reminderHint": "El recordatorio solo abre la app con el mensaje listo — nada se envía hasta que pulse enviar.",
};

export const PHASE_B_STRINGS: Record<PhaseBLanguage, Record<PhaseBKey, string>> = { en, ne, es };

export function phaseBFallback(language: string, key: string, params?: Record<string, string | number>): string {
  const dict = PHASE_B_STRINGS[(language as PhaseBLanguage)] ?? en;
  const value = (dict as Record<string, string>)[key] ?? (en as Record<string, string>)[key] ?? key;
  if (!params) return value;
  return value.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

// ---- money / dates -------------------------------------------------------

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

export const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return Number.isFinite(n) ? n : 0;
};

export function todayISO(now = new Date()): string {
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** counted − expected. Positive = extra cash, negative = short. */
export function cashDifference(counted: number, expected: number): number {
  return round2(num(counted) - num(expected));
}

export type DifferenceTone = "exact" | "short" | "over";
export function differenceTone(diff: number): DifferenceTone {
  if (Math.abs(diff) < 0.005) return "exact";
  return diff < 0 ? "short" : "over";
}

// ---- payment breakdown ---------------------------------------------------

export interface PaymentBreakdown {
  cash: number;
  esewa: number;
  fonepay: number;
  qr: number;
  card: number;
  splitCash: number;
}

export const emptyBreakdown = (): PaymentBreakdown => ({ cash: 0, esewa: 0, fonepay: 0, qr: 0, card: 0, splitCash: 0 });

/**
 * Accepts the contract breakdown {cash,esewa,fonepay,qr,card,splitCash} or
 * the existing shifts.js salesByMethod {CASH,ESEWA,FONEPAY,QR,CARD,SPLIT,…}.
 * Note: with salesByMethod the cash part of a split bill is already inside
 * CASH (per-tender payment rows), so SPLIT there is the whole split-bill
 * total shown on the split card — display only, excluded from totals below
 * when it came from salesByMethod. `splitIsSubset` flags that case.
 */
export function normalizeBreakdown(raw: unknown): { breakdown: PaymentBreakdown; splitIsSubset: boolean } {
  const b = emptyBreakdown();
  if (!raw || typeof raw !== "object") return { breakdown: b, splitIsSubset: false };
  const r = raw as Record<string, unknown>;
  if ("cash" in r || "esewa" in r || "splitCash" in r) {
    b.cash = round2(num(r.cash));
    b.esewa = round2(num(r.esewa));
    b.fonepay = round2(num(r.fonepay));
    b.qr = round2(num(r.qr));
    b.card = round2(num(r.card));
    b.splitCash = round2(num(r.splitCash));
    return { breakdown: b, splitIsSubset: false };
  }
  b.cash = round2(num(r.CASH));
  b.esewa = round2(num(r.ESEWA));
  b.fonepay = round2(num(r.FONEPAY));
  b.qr = round2(num(r.QR) + num(r.BANK) + num(r.UPI));
  b.card = round2(num(r.CARD));
  b.splitCash = round2(num(r.SPLIT));
  return { breakdown: b, splitIsSubset: b.splitCash > 0 };
}

export function breakdownTotal(b: PaymentBreakdown, splitIsSubset = false): number {
  return round2(b.cash + b.esewa + b.fonepay + b.qr + b.card + (splitIsSubset ? 0 : b.splitCash));
}

// ---- generic list unwrapping ---------------------------------------------

export function asArray<T = Record<string, unknown>>(raw: unknown, ...keys: string[]): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    for (const k of [...keys, "items", "data", "results", "rows"]) {
      if (Array.isArray(r[k])) return r[k] as T[];
    }
  }
  return [];
}

export function matchesSearch(query: string, ...fields: (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const digits = q.replace(/\D/g, "");
  return fields.some((f) => {
    if (!f) return false;
    if (f.toLowerCase().includes(q)) return true;
    return digits.length >= 3 && f.replace(/\D/g, "").includes(digits);
  });
}

// ---- expenses --------------------------------------------------------------

export const EXPENSE_CATEGORIES = ["rent", "tea", "transport", "electricity", "salary", "packaging", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const isExpenseCategory = (v: unknown): v is ExpenseCategory =>
  typeof v === "string" && (EXPENSE_CATEGORIES as readonly string[]).includes(v);

/** Localized category label; unknown categories fall back to "other". */
export function expenseCategoryLabel(category: string, language: string = "en"): string {
  const cat = isExpenseCategory(category) ? category : "other";
  return phaseBFallback(language, `expenses.cat.${cat}`);
}

export interface Expense {
  id: number;
  category: ExpenseCategory;
  amount: number;
  note: string | null;
  date: string; // YYYY-MM-DD
  createdAt?: string | null;
}

export function normalizeExpense(raw: Record<string, unknown>): Expense {
  const rawDate = String(raw.date ?? raw.expenseDate ?? raw.createdAt ?? "");
  return {
    id: num(raw.id),
    category: isExpenseCategory(raw.category) ? raw.category : "other",
    amount: round2(num(raw.amount)),
    note: raw.note != null ? String(raw.note) : raw.description != null ? String(raw.description) : null,
    date: rawDate.slice(0, 10),
    createdAt: raw.createdAt != null ? String(raw.createdAt) : null,
  };
}

export function normalizeExpenses(raw: unknown): Expense[] {
  return asArray<Record<string, unknown>>(raw, "expenses")
    .map(normalizeExpense)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
}

/** {total, byCategory} from /expenses/summary in any plausible shape, else
 *  computed from the list the page already has. */
export function normalizeExpenseSummary(
  raw: unknown,
  fallbackList: Expense[] = []
): { total: number; byCategory: { category: ExpenseCategory; total: number }[] } {
  const byCat = new Map<ExpenseCategory, number>();
  let total: number | null = null;
  if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    if (r.total != null) total = round2(num(r.total));
    else if (r.totalAmount != null) total = round2(num(r.totalAmount));
    const rows = asArray<Record<string, unknown>>(r.byCategory ?? r.categories ?? r.breakdown, "byCategory");
    for (const row of rows) {
      const cat = isExpenseCategory(row.category) ? row.category : "other";
      byCat.set(cat, round2((byCat.get(cat) ?? 0) + num(row.total ?? row.amount ?? row.sum)));
    }
    if (byCat.size === 0 && r.byCategory && typeof r.byCategory === "object" && !Array.isArray(r.byCategory)) {
      for (const [k, v] of Object.entries(r.byCategory as Record<string, unknown>)) {
        const cat = isExpenseCategory(k) ? k : "other";
        byCat.set(cat, round2((byCat.get(cat) ?? 0) + num(v)));
      }
    }
  }
  if (byCat.size === 0 && fallbackList.length > 0) {
    for (const e of fallbackList) byCat.set(e.category, round2((byCat.get(e.category) ?? 0) + e.amount));
  }
  const byCategory = EXPENSE_CATEGORIES.filter((c) => byCat.has(c)).map((category) => ({
    category,
    total: byCat.get(category) ?? 0,
  }));
  if (total === null) total = round2(byCategory.reduce((s, r) => s + r.total, 0));
  return { total, byCategory };
}

// ---- supplier payable ------------------------------------------------------

export interface SupplierPayable {
  supplierId: number;
  name: string;
  phone: string | null;
  imageFile: string | null;
  totalPurchased: number;
  totalPaid: number;
  due: number;
}

export function normalizeSupplierPayable(raw: Record<string, unknown>): SupplierPayable {
  const purchased = round2(num(raw.totalPurchased ?? raw.totalPurchases ?? raw.purchased ?? raw.totalPurchase));
  const paid = round2(num(raw.totalPaid ?? raw.paid));
  const dueRaw = raw.due ?? raw.totalDue ?? raw.payable ?? raw.balanceDue;
  return {
    supplierId: num(raw.supplierId ?? raw.id),
    name: String(raw.name ?? raw.supplierName ?? ""),
    phone: raw.phone != null ? String(raw.phone) : null,
    imageFile: raw.imageFile != null ? String(raw.imageFile) : null,
    totalPurchased: purchased,
    totalPaid: paid,
    due: dueRaw != null ? round2(num(dueRaw)) : round2(Math.max(0, purchased - paid)),
  };
}

export const sortPayable = (rows: SupplierPayable[]): SupplierPayable[] =>
  [...rows].sort((a, b) => b.due - a.due || a.name.localeCompare(b.name));

// ---- udharo ------------------------------------------------------------------

export interface UdharoRow {
  customerId: number;
  name: string;
  phone: string | null;
  imageFile: string | null;
  due: number;
  oldestDueAt: string | null;
  agingDays: number | null;
}

export function agingDaysFrom(oldestDueAt: string | null, now = new Date()): number | null {
  if (!oldestDueAt) return null;
  const t = Date.parse(oldestDueAt);
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / 86_400_000));
}

export type AgingBucket = "fresh" | "watch" | "old" | "unknown";
export function agingBucket(days: number | null): AgingBucket {
  if (days === null || !Number.isFinite(days)) return "unknown";
  if (days <= 7) return "fresh";
  if (days <= 30) return "watch";
  return "old";
}

export function normalizeUdharoRow(raw: Record<string, unknown>, now = new Date()): UdharoRow {
  const oldest = raw.oldestDueAt ?? raw.oldestDueDate ?? raw.oldestDue ?? raw.dueSince ?? null;
  const aging = (raw.agingDays ?? raw.oldestAgeDays) != null ? Math.max(0, Math.floor(num(raw.agingDays ?? raw.oldestAgeDays))) : agingDaysFrom(oldest ? String(oldest) : null, now);
  return {
    customerId: num(raw.customerId ?? raw.id),
    name: String(raw.name ?? raw.customerName ?? ""),
    phone: raw.phone != null ? String(raw.phone) : null,
    imageFile: raw.imageFile != null ? String(raw.imageFile) : null,
    due: round2(num(raw.due ?? raw.totalDue ?? raw.dueAmount)),
    oldestDueAt: oldest ? String(oldest) : null,
    agingDays: aging,
  };
}

export function sortUdharo(rows: UdharoRow[], mode: "oldest" | "largest" = "oldest"): UdharoRow[] {
  return [...rows].sort((a, b) =>
    mode === "largest"
      ? b.due - a.due || (b.agingDays ?? -1) - (a.agingDays ?? -1)
      : (b.agingDays ?? -1) - (a.agingDays ?? -1) || b.due - a.due
  );
}

// ---- reminder links (open-only, never auto-send) -----------------------------

/** Nepal mobile → international digits for wa.me (977 + 10-digit number). */
export function internationalPhone(phone: string | null | undefined): string {
  let d = (phone ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("9")) d = `977${d}`;
  else if (d.length === 11 && d.startsWith("0")) d = `977${d.slice(1)}`;
  return d;
}

/** Polite Nepali udharo reminder (customer-facing, always Nepali). */
export function reminderMessage(opts: { name: string; amount: number; shopName?: string | null; symbol?: string }): string {
  const shop = opts.shopName?.trim();
  const amount = `${opts.symbol ?? "Rs."} ${round2(num(opts.amount)).toFixed(2)}`;
  const from = shop ? ` — ${shop}` : "";
  return `नमस्ते ${opts.name} ज्यू, तपाईंको उधारो ${amount} तिर्न बाँकी छ। समय मिलाएर तिरिदिनुहोला है, धन्यवाद!${from}`;
}

export function whatsappReminderLink(phone: string | null | undefined, message: string): string {
  const intl = internationalPhone(phone);
  return intl
    ? `https://wa.me/${intl}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
}

/** Viber has no wa.me-style per-number web link; forward opens the share
 *  picker with the text ready. The operator picks the contact and sends. */
export function viberReminderLink(message: string): string {
  return `viber://forward?text=${encodeURIComponent(message)}`;
}

export function whatsappShareLink(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

// ---- day-end summary text + counted-cash draft -------------------------------

export function daySummaryText(opts: {
  date: string;
  shopName?: string | null;
  salesTotal: number;
  invoiceCount: number;
  breakdown: PaymentBreakdown;
  expensesTotal: number | null;
  expectedCash: number;
  countedCash: number | null;
  symbol?: string;
}): string {
  const sym = opts.symbol ?? "Rs.";
  const m = (n: number) => `${sym} ${round2(n).toFixed(2)}`;
  const b = opts.breakdown;
  const lines = [
    `${opts.shopName?.trim() || "Shop"} — day-end ${opts.date}`,
    `Sales: ${m(opts.salesTotal)} (${opts.invoiceCount} bills)`,
    `Cash ${m(b.cash)} · eSewa ${m(b.esewa)} · FonePay ${m(b.fonepay)} · QR ${m(b.qr)} · Card ${m(b.card)} · Split-cash ${m(b.splitCash)}`,
  ];
  if (opts.expensesTotal !== null) lines.push(`Expenses: ${m(opts.expensesTotal)}`);
  lines.push(`Expected cash: ${m(opts.expectedCash)}`);
  if (opts.countedCash !== null) {
    const diff = cashDifference(opts.countedCash, opts.expectedCash);
    lines.push(`Counted cash: ${m(opts.countedCash)} (difference ${diff >= 0 ? "+" : "−"}${m(Math.abs(diff))})`);
  }
  return lines.join("\n");
}

export const COUNTED_DRAFT_KEY = "nfs-pos-dayend-counted-v1";

export interface CountedDraft {
  version: 1;
  savedAt: number;
  date: string;
  shiftId: number | null;
  counted: string;
  note: string;
}

export function serializeCountedDraft(d: Omit<CountedDraft, "version" | "savedAt">, now = Date.now()): string {
  return JSON.stringify({ version: 1, savedAt: now, ...d } satisfies CountedDraft);
}

/** Restore only today's draft (yesterday's counted cash must not leak in). */
export function parseCountedDraft(raw: string | null, today = todayISO()): CountedDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Partial<CountedDraft>;
    if (d.version !== 1 || d.date !== today || typeof d.counted !== "string") return null;
    return {
      version: 1,
      savedAt: num(d.savedAt),
      date: d.date,
      shiftId: typeof d.shiftId === "number" ? d.shiftId : null,
      counted: d.counted,
      note: typeof d.note === "string" ? d.note : "",
    };
  } catch {
    return null;
  }
}
