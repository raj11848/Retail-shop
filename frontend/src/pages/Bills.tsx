import AccessTimeRoundedIcon from "@mui/icons-material/AccessTimeRounded";
import CalendarTodayRoundedIcon from "@mui/icons-material/CalendarTodayRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import FilterAltOffRoundedIcon from "@mui/icons-material/FilterAltOffRounded";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import PaymentsRoundedIcon from "@mui/icons-material/PaymentsRounded";
import ReceiptLongRoundedIcon from "@mui/icons-material/ReceiptLongRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import ShoppingBagRoundedIcon from "@mui/icons-material/ShoppingBagRounded";
import TrendingUpRoundedIcon from "@mui/icons-material/TrendingUpRounded";
import {
  Box, Button, Card, Chip, Divider, Grid2 as Grid, InputAdornment, MenuItem, Paper, Stack, TablePagination, TextField, Typography,
} from "@mui/material";
import { ReactNode, useEffect, useState } from "react";
import { api, qs } from "../api";
import { useAuth } from "../auth";
import { Alert, Modal, money, PageHeader, qty, Section, StatCard, Table, Tabs, today, useLoad, when } from "../ui";

type Filters = { frm: string; to: string; shift_id: string; cashier_id: string; method: string; bill_no: string };

const METHOD_LABEL: Record<string, string> = { CASH: "Cash", CARD: "Card", UPI: "UPI", POINTS: "Points", CREDIT: "Store credit" };

function shiftDays(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function presets(t: string): [string, string, string][] {
  return [
    ["Today", t, t],
    ["Yesterday", shiftDays(t, -1), shiftDays(t, -1)],
    ["Last 7 days", shiftDays(t, -6), t],
    ["This month", t.slice(0, 8) + "01", t],
  ];
}

function longDate(iso: string) {
  return new Date(iso + "T00:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function shortTime(v: string) {
  return new Date(v).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export default function Bills() {
  const { user } = useAuth();
  const isCashier = user?.role === "CASHIER";
  const t = today();
  const [f, setF] = useState<Filters>({ frm: t, to: t, shift_id: "", cashier_id: "", method: "", bill_no: "" });
  const [billInput, setBillInput] = useState("");
  const [tab, setTab] = useState("bills");
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(25);
  const [openBill, setOpenBill] = useState<number | null>(null);
  const [openShift, setOpenShift] = useState<any>(null);

  const set = (patch: Partial<Filters>) => {
    setF((cur) => ({ ...cur, ...patch }));
    setPage(0);
  };
  useEffect(() => setPage(0), [perPage]);

  const base = { frm: f.frm, to: f.to };
  const opts = useLoad<any>(() => api.get(`/bills/filters${qs(base)}`), [f.frm, f.to]);
  const bills = useLoad<any>(
    () => api.get(`/bills${qs({ ...base, shift_id: f.shift_id, cashier_id: f.cashier_id, method: f.method, bill_no: f.bill_no, limit: perPage, offset: page * perPage })}`),
    [f, page, perPage],
  );
  const shifts = useLoad<any[]>(() => api.get(`/bills/shifts${qs({ ...base, cashier_id: f.cashier_id, shift_id: f.shift_id })}`), [f.frm, f.to, f.cashier_id, f.shift_id]);
  const days = useLoad<any[]>(() => api.get(`/bills/days${qs({ ...base, cashier_id: f.cashier_id })}`), [f.frm, f.to, f.cashier_id]);

  const s = bills.data?.summary;
  const filtered = !!(f.shift_id || f.cashier_id || f.method || f.bill_no);
  const singleDay = f.frm === f.to;
  const selectedShift = f.shift_id ? shifts.data?.find((x) => String(x.shift_id) === f.shift_id) : null;
  const dayRow = singleDay ? days.data?.find((d) => d.business_date === f.frm) : null;

  const exportCsv = async () => {
    // All bills for the current filters, not just this page.
    const all = await api.get(`/bills${qs({ ...base, shift_id: f.shift_id, cashier_id: f.cashier_id, method: f.method, bill_no: f.bill_no, limit: 500 })}`);
    const head = ["bill", "business_date", "time", "shift", "cashier", "customer", "lines", "subtotal", "discount", "tax", "total", "payment", "refunded"];
    const lines = all.bills.map((b: any) => [`${b.outlet_code}-${b.bill_no}`, b.business_date, b.created_at, b.shift_id, b.cashier, b.customer ?? "", b.lines,
      b.subtotal, b.discount_total, b.tax_total, b.grand_total, b.methods, b.refunded].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(","));
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `bills_${f.frm}_${f.to}.csv`;
    a.click();
  };

  return (
    <Box>
      <PageHeader
        title="Bills"
        subtitle={isCashier ? "Every bill you have rung up, with your shift and day totals." : "Every bill rung up at the tills, with shift and day summaries."}
        actions={<Button variant="outlined" startIcon={<DownloadRoundedIcon />} onClick={exportCsv} disabled={!s?.bills}>Export CSV</Button>}
      />

      {/* Filters */}
      <Card sx={{ p: 2, mb: 3 }}>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          {presets(t).map(([label, a, b]) => (
            <Chip key={label} label={label} clickable color={f.frm === a && f.to === b ? "primary" : "default"} variant={f.frm === a && f.to === b ? "filled" : "outlined"}
              onClick={() => set({ frm: a, to: b, shift_id: "" })} />
          ))}
        </Stack>
        <Grid container spacing={1.5}>
          <Grid size={{ xs: 6, md: 2 }}>
            <TextField fullWidth label="From" type="date" value={f.frm} onChange={(e) => e.target.value && set({ frm: e.target.value, shift_id: "" })} slotProps={{ inputLabel: { shrink: true } }} />
          </Grid>
          <Grid size={{ xs: 6, md: 2 }}>
            <TextField fullWidth label="To" type="date" value={f.to} onChange={(e) => e.target.value && set({ to: e.target.value, shift_id: "" })} slotProps={{ inputLabel: { shrink: true } }} />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 3 }}>
            <TextField select fullWidth label="Shift" value={f.shift_id} onChange={(e) => set({ shift_id: e.target.value })}>
              <MenuItem value="">All shifts</MenuItem>
              {(opts.data?.shifts || []).map((x: any) => (
                <MenuItem key={x.shift_id} value={String(x.shift_id)}>
                  #{x.shift_id} · {x.cashier} · {new Date(x.opened_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })} {shortTime(x.opened_at)}{x.closed_at ? "" : " (open)"}
                </MenuItem>
              ))}
            </TextField>
          </Grid>
          {!isCashier && (
            <Grid size={{ xs: 12, sm: 6, md: 2 }}>
              <TextField select fullWidth label="Cashier" value={f.cashier_id} onChange={(e) => set({ cashier_id: e.target.value })}>
                <MenuItem value="">All cashiers</MenuItem>
                {(opts.data?.cashiers || []).map((c: any) => <MenuItem key={c.user_id} value={String(c.user_id)}>{c.name}</MenuItem>)}
              </TextField>
            </Grid>
          )}
          <Grid size={{ xs: 6, sm: 6, md: isCashier ? 2 : 1.5 }}>
            <TextField select fullWidth label="Payment" value={f.method} onChange={(e) => set({ method: e.target.value })}>
              <MenuItem value="">Any</MenuItem>
              {Object.entries(METHOD_LABEL).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid size={{ xs: 6, sm: 6, md: isCashier ? 3 : 1.5 }}>
            <TextField fullWidth label="Bill no." value={billInput} onChange={(e) => setBillInput(e.target.value.replace(/\D/g, ""))}
              onKeyDown={(e) => e.key === "Enter" && set({ bill_no: billInput })} onBlur={() => billInput !== f.bill_no && set({ bill_no: billInput })}
              slotProps={{ htmlInput: { inputMode: "numeric" }, input: { startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> } }} />
          </Grid>
        </Grid>
        {filtered && (
          <Button size="small" color="inherit" startIcon={<FilterAltOffRoundedIcon />} sx={{ mt: 1.5 }}
            onClick={() => { setBillInput(""); set({ shift_id: "", cashier_id: "", method: "", bill_no: "" }); }}>
            Clear filters
          </Button>
        )}
      </Card>

      {/* Shift summary when one shift is chosen; day summary when one day is chosen */}
      {selectedShift && <ShiftSummary row={selectedShift} />}
      {!selectedShift && dayRow && !filtered && <DaySummary row={dayRow} />}

      <Tabs tabs={[["bills", `Bills${s ? ` (${s.bills})` : ""}`], ["shifts", `Shifts${shifts.data ? ` (${shifts.data.length})` : ""}`], ["days", "Days"]]} value={tab} onChange={setTab} />
      <Alert>{bills.error || shifts.error || days.error}</Alert>

      {tab === "bills" && (
        <>
          <Grid container spacing={2.5} sx={{ mb: 3 }}>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Bills" value={s?.bills ?? "…"} icon={<ReceiptLongRoundedIcon fontSize="small" />} hint={s?.first_bill ? `${shortTime(s.first_bill)} – ${shortTime(s.last_bill)}` : undefined} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Sales" value={s ? money(s.total) : "…"} icon={<TrendingUpRoundedIcon fontSize="small" />} color="success" hint={s ? `${money(s.discounts)} discounts · ${money(s.tax)} tax` : undefined} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Average bill" value={s ? money(s.avg_bill) : "…"} icon={<ShoppingBagRoundedIcon fontSize="small" />} color="warning" hint={s ? `${s.customers} known customers` : undefined} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Net after refunds" value={s ? money(s.net) : "…"} icon={<PaymentsRoundedIcon fontSize="small" />} color="secondary" hint={s ? `${s.refunds.returns} returns · ${money(s.refunds.amount)}` : undefined} /></Grid>
          </Grid>
          {s?.by_method?.length > 0 && <MethodSplit rows={s.by_method} total={Number(s.total)} />}
          <Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden", mb: 3 }}>
            <Table
              outlined={false}
              rows={bills.data?.bills ?? null}
              rowKey={(r) => r.sale_id}
              onRow={(r) => setOpenBill(r.sale_id)}
              empty="No bills match these filters"
              cols={[
                { key: "bill_no", label: "Bill", render: (r) => <Typography variant="body2" fontWeight={700}>{r.outlet_code}-{r.bill_no}</Typography> },
                { key: "created_at", label: "Time", render: (r) => <Box><Typography variant="body2">{shortTime(r.created_at)}</Typography>{!singleDay && <Typography variant="caption" color="text.secondary">{longDate(r.business_date)}</Typography>}</Box> },
                { key: "shift_id", label: "Shift", render: (r) => <Chip size="small" variant="outlined" label={`#${r.shift_id}`} onClick={(e) => { e.stopPropagation(); set({ shift_id: String(r.shift_id) }); }} /> },
                ...(isCashier ? [] : [{ key: "cashier", label: "Cashier" }]),
                { key: "customer", label: "Customer", render: (r: any) => r.customer || <Typography variant="body2" color="text.disabled">Walk-in</Typography> },
                { key: "units", label: "Items", num: true, render: (r: any) => qty(r.units) },
                { key: "methods", label: "Paid by", render: (r: any) => <Stack direction="row" spacing={0.5}>{(r.methods || "").split(",").filter(Boolean).map((m: string) => <Chip key={m} size="small" label={METHOD_LABEL[m] || m} />)}</Stack> },
                {
                  key: "grand_total", label: "Total", num: true, render: (r: any) => (
                    <Box>
                      <Typography variant="body2" fontWeight={700}>{money(r.grand_total)}</Typography>
                      {Number(r.refunded) > 0 && <Typography variant="caption" color="error.main">−{money(r.refunded)} returned</Typography>}
                      {r.overridden && <Typography variant="caption" color="warning.main" display="block">manager discount</Typography>}
                    </Box>
                  ),
                },
              ]}
            />
            {(s?.bills ?? 0) > 0 && (
              <TablePagination
                component="div"
                count={s.bills}
                page={page}
                onPageChange={(_, p) => setPage(p)}
                rowsPerPage={perPage}
                onRowsPerPageChange={(e) => setPerPage(Number(e.target.value))}
                rowsPerPageOptions={[25, 50, 100]}
                sx={{ borderTop: 1, borderColor: "divider" }}
              />
            )}
          </Paper>
        </>
      )}

      {tab === "shifts" && (
        <Table
          rows={shifts.data}
          rowKey={(r) => r.shift_id}
          onRow={setOpenShift}
          empty="No shifts opened in this period"
          cols={[
            { key: "shift_id", label: "Shift", render: (r) => <Typography variant="body2" fontWeight={700}>#{r.shift_id}</Typography> },
            { key: "cashier", label: "Cashier" },
            { key: "opened_at", label: "Opened", render: (r) => when(r.opened_at) },
            { key: "closed_at", label: "Closed", render: (r) => (r.closed_at ? shortTime(r.closed_at) : <Chip size="small" color="info" label="Open" />) },
            { key: "bills", label: "Bills", num: true },
            { key: "sales", label: "Sales", num: true, render: (r) => <Typography variant="body2" fontWeight={600}>{money(r.sales)}</Typography> },
            { key: "cash", label: "Cash", num: true, render: (r) => money(r.cash) },
            { key: "card", label: "Card", num: true, render: (r) => money(r.card) },
            { key: "upi", label: "UPI", num: true, render: (r) => money(r.upi) },
            { key: "refunds", label: "Refunds", num: true, render: (r) => (Number(r.refunds) ? money(r.refunds) : "—") },
            { key: "variance", label: "Cash variance", num: true, render: (r) => <VarianceChip v={r.variance} /> },
          ]}
        />
      )}

      {tab === "days" && (
        <Table
          rows={days.data}
          rowKey={(r) => r.business_date}
          onRow={(r) => { set({ frm: r.business_date, to: r.business_date, shift_id: "" }); setTab("bills"); }}
          empty="No days in this period"
          cols={[
            { key: "business_date", label: "Business day", render: (r) => <Typography variant="body2" fontWeight={600}>{longDate(r.business_date)}</Typography> },
            { key: "closed_at", label: "Status", render: (r) => (r.closed_at ? <Chip size="small" icon={<LockRoundedIcon />} label="Closed" color="success" variant="outlined" /> : <Chip size="small" label="Open" color="info" variant="outlined" />) },
            { key: "bills", label: "Bills", num: true },
            { key: "shifts", label: "Shifts", num: true },
            { key: "total", label: "Sales", num: true, render: (r) => money(r.total) },
            { key: "discounts", label: "Discounts", num: true, render: (r) => money(r.discounts) },
            { key: "refunds", label: "Refunds", num: true, render: (r) => (Number(r.refunds) ? money(r.refunds) : "—") },
            { key: "net", label: "Net", num: true, render: (r) => <Typography variant="body2" fontWeight={700}>{money(r.net)}</Typography> },
            { key: "cash", label: "Cash", num: true, render: (r) => money(r.cash) },
            { key: "card", label: "Card", num: true, render: (r) => money(r.card) },
            { key: "upi", label: "UPI", num: true, render: (r) => money(r.upi) },
          ]}
        />
      )}

      {openBill && <BillDetail saleId={openBill} onClose={() => setOpenBill(null)} />}
      {openShift && (
        <Modal title={`Shift #${openShift.shift_id} · ${openShift.cashier}`} onClose={() => setOpenShift(null)} wide
          actions={<Button variant="contained" onClick={() => { set({ shift_id: String(openShift.shift_id) }); setTab("bills"); setOpenShift(null); }}>View this shift's bills</Button>}>
          <ShiftSummary row={openShift} bare />
        </Modal>
      )}
    </Box>
  );
}

function VarianceChip({ v }: { v: any }) {
  if (v == null) return <Typography variant="body2" color="text.disabled">—</Typography>;
  const n = Number(v);
  return <Chip size="small" variant="outlined" color={n === 0 ? "success" : n < 0 ? "error" : "warning"} label={n === 0 ? "Balanced" : money(n)} />;
}

function MethodSplit({ rows, total }: { rows: any[]; total: number }) {
  return (
    <Card sx={{ p: 2, mb: 3 }}>
      <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap divider={<Divider orientation="vertical" flexItem />}>
        {rows.map((m) => (
          <Box key={m.method}>
            <Typography variant="caption" color="text.secondary">{METHOD_LABEL[m.method] || m.method} · {m.bills} bills</Typography>
            <Typography variant="subtitle1">{money(m.amount)} <Typography component="span" variant="caption" color="text.secondary">{total ? `${((Number(m.amount) / total) * 100).toFixed(0)}%` : ""}</Typography></Typography>
          </Box>
        ))}
      </Stack>
    </Card>
  );
}

function Line({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <Stack direction="row" justifyContent="space-between" sx={{ py: 0.5 }}>
      <Typography variant="body2" color={strong ? "text.primary" : "text.secondary"} fontWeight={strong ? 700 : 400}>{label}</Typography>
      <Typography component="div" variant="body2" fontWeight={strong ? 700 : 500} sx={{ fontVariantNumeric: "tabular-nums" }}>{value}</Typography>
    </Stack>
  );
}

/** The cash-up view of one shift: takings by method, the cash drawer, and the variance. */
function ShiftSummary({ row, bare }: { row: any; bare?: boolean }) {
  const cashExpected = row.expected_cash ?? Number(row.opening_float) + Number(row.cash) - Number(row.cash_refunds);
  const body = (
    <Grid container spacing={3}>
      <Grid size={{ xs: 12, md: 4 }}>
        <Typography variant="overline" color="text.secondary">Shift</Typography>
        <Line label="Cashier" value={row.cashier} />
        <Line label="Opened" value={when(row.opened_at)} />
        <Line label="Closed" value={row.closed_at ? when(row.closed_at) : <Chip size="small" color="info" label="Still open" />} />
        <Line label="Bills" value={row.bills} />
        {Number(row.held) > 0 && <Line label="Held bills" value={<Chip size="small" color="warning" label={row.held} />} />}
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <Typography variant="overline" color="text.secondary">Takings</Typography>
        <Line label="Cash" value={money(row.cash)} />
        <Line label="Card" value={money(row.card)} />
        <Line label="UPI" value={money(row.upi)} />
        {Number(row.other) > 0 && <Line label="Points & store credit" value={money(row.other)} />}
        <Divider sx={{ my: 0.5 }} />
        <Line label="Sales" value={money(row.sales)} strong />
        <Line label="Discounts given" value={money(row.discounts)} />
        <Line label="Refunds" value={money(row.refunds)} />
      </Grid>
      <Grid size={{ xs: 12, md: 4 }}>
        <Typography variant="overline" color="text.secondary">Cash drawer</Typography>
        <Line label="Opening float" value={money(row.opening_float)} />
        <Line label="+ Cash sales" value={money(row.cash)} />
        <Line label="− Cash refunds" value={money(row.cash_refunds)} />
        <Divider sx={{ my: 0.5 }} />
        <Line label="Expected" value={money(cashExpected)} strong />
        <Line label="Counted" value={row.counted_cash == null ? "Not counted yet" : money(row.counted_cash)} />
        <Line label="Variance" value={<VarianceChip v={row.variance} />} />
      </Grid>
    </Grid>
  );
  if (bare) return body;
  return (
    <Section title={<Stack direction="row" spacing={1} alignItems="center"><AccessTimeRoundedIcon fontSize="small" color="primary" /><span>Shift #{row.shift_id} summary</span></Stack>}>
      {body}
    </Section>
  );
}

/** The day's totals, as they will be (or were) locked at day close. */
function DaySummary({ row }: { row: any }) {
  return (
    <Section
      title={<Stack direction="row" spacing={1} alignItems="center"><CalendarTodayRoundedIcon fontSize="small" color="primary" /><span>Day summary · {longDate(row.business_date)}</span></Stack>}
      action={row.closed_at ? <Chip size="small" icon={<LockRoundedIcon />} color="success" variant="outlined" label={`Closed ${shortTime(row.closed_at)}`} /> : <Chip size="small" color="info" variant="outlined" label="Open" />}
    >
      <Grid container spacing={3}>
        <Grid size={{ xs: 12, md: 4 }}>
          <Typography variant="overline" color="text.secondary">Activity</Typography>
          <Line label="Bills" value={row.bills} />
          <Line label="Shifts" value={row.shifts} />
          <Line label="Cashiers" value={row.cashiers} />
          <Line label="Returns" value={row.returns} />
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <Typography variant="overline" color="text.secondary">Sales</Typography>
          <Line label="Gross" value={money(row.gross)} />
          <Line label="− Discounts" value={money(row.discounts)} />
          <Line label="+ Tax" value={money(row.tax)} />
          <Line label="Sales total" value={money(row.total)} strong />
          <Line label="− Refunds" value={money(row.refunds)} />
          <Line label="Net" value={money(row.net)} strong />
        </Grid>
        <Grid size={{ xs: 12, md: 4 }}>
          <Typography variant="overline" color="text.secondary">By payment method</Typography>
          <Line label="Cash" value={money(row.cash)} />
          <Line label="Card" value={money(row.card)} />
          <Line label="UPI" value={money(row.upi)} />
          {Number(row.other) > 0 && <Line label="Points & store credit" value={money(row.other)} />}
        </Grid>
      </Grid>
    </Section>
  );
}

function BillDetail({ saleId, onClose }: { saleId: number; onClose: () => void }) {
  const d = useLoad<any>(() => api.get(`/sales/${saleId}`), [saleId]);
  const b = d.data;
  return (
    <Modal title={b ? `Bill ${b.outlet_code}-${b.bill_no}` : "Bill"} onClose={onClose} wide>
      <Alert>{d.error}</Alert>
      {b && (
        <>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2.5 }}>
            <Chip label={when(b.created_at)} />
            <Chip label={`Shift #${b.shift_id}`} variant="outlined" />
            <Chip label={`Cashier: ${b.cashier}`} variant="outlined" />
            <Chip label={b.customer_name ? `${b.customer_name} · ${b.customer_phone}` : "Walk-in customer"} variant="outlined" />
            {b.points_earned > 0 && <Chip color="warning" variant="outlined" label={`${b.points_earned} points earned`} />}
            {b.approved_by && <Chip color="warning" variant="outlined" label="Manager-approved discount" />}
          </Stack>
          <Table
            dense
            rows={b.items}
            rowKey={(r) => r.sale_item_id}
            cols={[
              { key: "name", label: "Item", render: (r) => <Box><Typography variant="body2" fontWeight={600}>{r.name}</Typography><Typography variant="caption" color="text.secondary">{r.sku}</Typography></Box> },
              { key: "qty", label: "Qty", num: true, render: (r) => qty(r.qty) },
              { key: "unit_price", label: "Price", num: true, render: (r) => money(r.unit_price) },
              { key: "discount", label: "Discount", num: true, render: (r) => (Number(r.discount) ? `−${money(r.discount)}` : "—") },
              { key: "tax_amount", label: "Tax", num: true, render: (r) => `${money(r.tax_amount)} (${Number(r.tax_rate)}%)` },
              { key: "line_total", label: "Total", num: true, render: (r) => <Typography variant="body2" fontWeight={600}>{money(r.line_total)}</Typography> },
              { key: "returned_qty", label: "Returned", num: true, render: (r) => (Number(r.returned_qty) ? <Chip size="small" color="error" variant="outlined" label={qty(r.returned_qty)} /> : "—") },
            ]}
          />
          <Grid container spacing={3}>
            <Grid size={{ xs: 12, md: 6 }}>
              <Typography variant="overline" color="text.secondary">Payments</Typography>
              {b.payments.map((p: any, i: number) => <Line key={i} label={`${METHOD_LABEL[p.method] || p.method}${p.reference ? ` · ${p.reference}` : ""}`} value={money(p.amount)} />)}
              {b.returns.length > 0 && (
                <>
                  <Typography variant="overline" color="text.secondary" display="block" sx={{ mt: 1.5 }}>Returns</Typography>
                  {b.returns.map((r: any) => <Line key={r.return_id} label={`Return #${r.return_no} · ${when(r.created_at)} · ${r.refund_method}`} value={`−${money(r.total)}`} />)}
                </>
              )}
            </Grid>
            <Grid size={{ xs: 12, md: 6 }}>
              <Typography variant="overline" color="text.secondary">Totals</Typography>
              <Line label="Subtotal" value={money(b.subtotal)} />
              <Line label="Discount" value={`−${money(b.discount_total)}`} />
              <Line label="Tax" value={money(b.tax_total)} />
              <Divider sx={{ my: 0.5 }} />
              <Line label="Total" value={money(b.grand_total)} strong />
            </Grid>
          </Grid>
        </>
      )}
    </Modal>
  );
}
