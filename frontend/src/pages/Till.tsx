import AddRoundedIcon from "@mui/icons-material/AddRounded";
import ClearAllRoundedIcon from "@mui/icons-material/ClearAllRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PersonAddAltRoundedIcon from "@mui/icons-material/PersonAddAltRounded";
import PersonRoundedIcon from "@mui/icons-material/PersonRounded";
import PrintRoundedIcon from "@mui/icons-material/PrintRounded";
import QrCodeScannerRoundedIcon from "@mui/icons-material/QrCodeScannerRounded";
import RemoveRoundedIcon from "@mui/icons-material/RemoveRounded";
import RestoreRoundedIcon from "@mui/icons-material/RestoreRounded";
import ScheduleRoundedIcon from "@mui/icons-material/ScheduleRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import {
  alpha, Avatar, Box, Button, Card, CardContent, Chip, Divider, Grid2 as Grid, IconButton, InputAdornment, MenuItem,
  Stack, Table as MuiTable, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography, useTheme,
} from "@mui/material";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, newKey, qs } from "../api";
import { useAuth } from "../auth";
import { Alert, Empty, Modal, money, ProductHit, ProductSearch, qty, Table, useAction, useLoad, when } from "../ui";

type Line = { product_id: number; name: string; sku: string; price: number; qty: number; discount_pct: number; on_hand: number | null };
type Customer = { customer_id: number; name: string | null; phone: string; loyalty_points: number; store_credit: string };
type Quote = { lines: any[]; subtotal: string; discount_total: string; tax_total: string; grand_total: string; needs_override: boolean };

export default function Till() {
  const { user } = useAuth();
  const nav = useNavigate();
  const shift = useLoad(() => api.get("/shifts/current"), []);
  const [lines, setLines] = useState<Line[]>([]);
  const [billDisc, setBillDisc] = useState(0);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState<any>(null);
  const [showHeld, setShowHeld] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const holdAct = useAction();

  const cartBody = useMemo(
    () => ({
      lines: lines.map((l) => ({ product_id: l.product_id, qty: l.qty, discount_pct: l.discount_pct })),
      customer_id: customer?.customer_id ?? null,
      bill_discount_pct: billDisc,
    }),
    [lines, customer, billDisc],
  );

  // Server-side pricing: totals always come from the API.
  useEffect(() => {
    if (lines.length === 0) {
      setQuote(null);
      setQuoteErr(null);
      return;
    }
    const t = setTimeout(() => {
      api.post<Quote>("/sales/quote", cartBody).then((q) => {
        setQuote(q);
        setQuoteErr(null);
      }).catch((e) => setQuoteErr(e.message));
    }, 120);
    return () => clearTimeout(t);
  }, [cartBody, lines.length]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        scanRef.current?.focus();
      }
      if (e.key === "F9" && lines.length && !paying) {
        e.preventDefault();
        setPaying(true);
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [lines.length, paying]);

  const add = (p: ProductHit) => {
    setNotice(null);
    setLines((ls) => {
      const i = ls.findIndex((l) => l.product_id === p.product_id);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      return [...ls, { product_id: p.product_id, name: p.name, sku: p.sku, price: Number(p.selling_price), qty: 1, discount_pct: 0,
        on_hand: p.qty_on_hand == null ? null : Number(p.qty_on_hand) }];
    });
  };

  const update = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const remove = (i: number) => setLines((ls) => ls.filter((_, j) => j !== i));
  const clear = () => {
    setLines([]);
    setCustomer(null);
    setBillDisc(0);
    setQuote(null);
    scanRef.current?.focus();
  };

  const hold = () =>
    holdAct.run(async () => {
      await api.post("/sales/hold", cartBody);
      clear();
      setNotice("Bill put on hold.");
    });

  const resume = async (saleId: number) => {
    const cart = await api.post(`/sales/${saleId}/resume`);
    const loaded: Line[] = [];
    for (const l of cart.lines) {
      const p = await api.get(`/products/${l.product_id}`);
      loaded.push({ product_id: p.product_id, name: p.name, sku: p.sku, price: Number(p.selling_price), qty: Number(l.qty),
        discount_pct: Number(l.discount_pct), on_hand: null });
    }
    setLines(loaded);
    if (cart.customer_id) setCustomer(await api.get(`/customers/${cart.customer_id}`));
    setShowHeld(false);
  };

  if (shift.loading && !shift.data) return null;
  if (!shift.data)
    return (
      <Card sx={{ maxWidth: 520, mx: "auto", mt: 6, textAlign: "center" }}>
        <CardContent sx={{ p: 5 }}>
          <Avatar sx={{ mx: "auto", mb: 2, width: 56, height: 56, bgcolor: "primary.main" }}><ScheduleRoundedIcon /></Avatar>
          <Typography variant="h6">No open shift</Typography>
          <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>Open a shift with your opening float before you start selling.</Typography>
          <Button variant="contained" size="large" onClick={() => nav("/shift")}>Open shift</Button>
        </CardContent>
      </Card>
    );

  const quoteLine = (i: number) => quote?.lines?.[i];
  const itemCount = lines.reduce((s, l) => s + l.qty, 0);

  return (
    <Grid container spacing={3}>
      <Grid size={{ xs: 12, lg: 8 }}>
        <Card>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ p: 2 }}>
            <ProductSearch onPick={add} autoFocus inputRef={scanRef} size="medium" />
            <Stack direction="row" spacing={0.5} sx={{ display: { xs: "none", md: "flex" } }}>
              <Chip size="small" variant="outlined" label="F2 scan" />
              <Chip size="small" variant="outlined" label="F9 pay" />
            </Stack>
          </Stack>
          <Divider />
          {notice && <Box sx={{ px: 2 }}><Alert kind="ok" onClose={() => setNotice(null)}>{notice}</Alert></Box>}
          {lines.length === 0 ? (
            <Box sx={{ py: 10 }}>
              <Empty icon={<QrCodeScannerRoundedIcon />}>Scan an item or search to start a bill.</Empty>
            </Box>
          ) : (
            <TableContainer>
              <MuiTable>
                <TableHead>
                  <TableRow>
                    <TableCell>Item</TableCell>
                    <TableCell align="right">Price</TableCell>
                    <TableCell align="center">Qty</TableCell>
                    <TableCell align="right">Disc %</TableCell>
                    <TableCell align="right">Total</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {lines.map((l, i) => (
                    <TableRow key={l.product_id} hover>
                      <TableCell>
                        <Typography fontWeight={600}>{l.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {l.sku}
                          {l.on_hand != null && l.qty > l.on_hand && <Box component="span" sx={{ color: "warning.main" }}> · only {qty(l.on_hand)} in stock</Box>}
                        </Typography>
                      </TableCell>
                      <TableCell align="right">{money(l.price)}</TableCell>
                      <TableCell align="center">
                        <Stack direction="row" alignItems="center" justifyContent="center" spacing={0.5}>
                          <IconButton size="small" onClick={() => (l.qty > 1 ? update(i, { qty: l.qty - 1 }) : remove(i))} aria-label={`Decrease ${l.name}`}><RemoveRoundedIcon fontSize="small" /></IconButton>
                          <TextField
                            value={l.qty}
                            type="number"
                            onChange={(e) => update(i, { qty: Math.max(Number(e.target.value) || 0, 0) })}
                            sx={{ width: 72 }}
                            slotProps={{ htmlInput: { min: 0, step: "any", style: { textAlign: "center" }, "aria-label": `Quantity of ${l.name}` } }}
                          />
                          <IconButton size="small" onClick={() => update(i, { qty: l.qty + 1 })} aria-label={`Increase ${l.name}`}><AddRoundedIcon fontSize="small" /></IconButton>
                        </Stack>
                      </TableCell>
                      <TableCell align="right">
                        <TextField
                          value={l.discount_pct}
                          type="number"
                          onChange={(e) => update(i, { discount_pct: Math.min(Math.max(Number(e.target.value) || 0, 0), 100) })}
                          sx={{ width: 76 }}
                          slotProps={{ htmlInput: { min: 0, max: 100, step: "any", style: { textAlign: "right" }, "aria-label": `Discount on ${l.name}` } }}
                        />
                      </TableCell>
                      <TableCell align="right"><Typography fontWeight={600}>{quoteLine(i) ? money(quoteLine(i).line_total) : "…"}</Typography></TableCell>
                      <TableCell align="right" padding="checkbox">
                        <Tooltip title="Remove"><IconButton onClick={() => remove(i)} aria-label={`Remove ${l.name}`}><DeleteOutlineRoundedIcon /></IconButton></Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </MuiTable>
            </TableContainer>
          )}
        </Card>
      </Grid>

      <Grid size={{ xs: 12, lg: 4 }}>
        <Stack spacing={2.5} sx={{ position: { lg: "sticky" }, top: { lg: 88 } }}>
          <CustomerPanel customer={customer} onChange={setCustomer} />
          <Card>
            <CardContent sx={{ p: 2.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Typography variant="subtitle1">Order summary</Typography>
                <Chip size="small" label={`${qty(itemCount)} item${itemCount === 1 ? "" : "s"}`} />
              </Stack>
              <TextField
                label="Bill discount"
                type="number"
                fullWidth
                value={billDisc}
                onChange={(e) => setBillDisc(Math.min(Math.max(Number(e.target.value) || 0, 0), 100))}
                slotProps={{ input: { endAdornment: <InputAdornment position="end">%</InputAdornment> }, htmlInput: { min: 0, max: 100, step: "any" } }}
              />
              <Stack spacing={1} sx={{ mt: 2.5 }}>
                <SummaryRow label="Subtotal" value={money(quote?.subtotal)} />
                <SummaryRow label="Discount" value={`−${money(quote?.discount_total)}`} />
                <SummaryRow label="Tax" value={money(quote?.tax_total)} />
                <Divider sx={{ my: 1 }} />
                <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                  <Typography variant="h6">Total</Typography>
                  <Typography variant="h4" sx={{ fontVariantNumeric: "tabular-nums" }}>{money(quote?.grand_total)}</Typography>
                </Stack>
              </Stack>
              {quote?.needs_override && <Alert kind="info">Discount is above your {Number(user?.discount_limit_pct)}% limit: a manager PIN is needed at payment.</Alert>}
              <Alert>{quoteErr || holdAct.error}</Alert>
              <Button fullWidth variant="contained" size="large" sx={{ mt: 2, py: 1.75, fontSize: 17 }}
                disabled={!lines.length || !quote || lines.some((l) => l.qty <= 0)} onClick={() => setPaying(true)}>
                Charge {quote ? money(quote.grand_total) : ""}
              </Button>
              <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                <Button fullWidth variant="outlined" startIcon={<PauseRoundedIcon />} disabled={!lines.length || holdAct.busy} onClick={hold}>Hold</Button>
                <Button fullWidth variant="outlined" startIcon={<RestoreRoundedIcon />} onClick={() => setShowHeld(true)}>Held</Button>
                <Button fullWidth color="inherit" startIcon={<ClearAllRoundedIcon />} disabled={!lines.length} onClick={clear}>Clear</Button>
              </Stack>
            </CardContent>
          </Card>
          <ShiftMini shift={shift.data} />
        </Stack>
      </Grid>

      {paying && quote && (
        <PayDialog
          quote={quote}
          cart={cartBody}
          customer={customer}
          onClose={() => setPaying(false)}
          onDone={(sale) => {
            setPaying(false);
            setReceipt(sale);
            clear();
            shift.reload();
          }}
        />
      )}
      {receipt && <Receipt sale={receipt} onClose={() => { setReceipt(null); scanRef.current?.focus(); }} />}
      {showHeld && <HeldBills onClose={() => setShowHeld(false)} onResume={resume} hasCart={lines.length > 0} />}
    </Grid>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" justifyContent="space-between">
      <Typography color="text.secondary">{label}</Typography>
      <Typography sx={{ fontVariantNumeric: "tabular-nums" }}>{value}</Typography>
    </Stack>
  );
}

function ShiftMini({ shift }: { shift: any }) {
  return (
    <Card sx={{ bgcolor: "action.hover", border: 0 }}>
      <Stack direction="row" spacing={2} sx={{ p: 2 }} divider={<Divider orientation="vertical" flexItem />}>
        <Box><Typography variant="caption" color="text.secondary">Shift</Typography><Typography variant="subtitle2">#{shift.shift_id}</Typography></Box>
        <Box><Typography variant="caption" color="text.secondary">Bills</Typography><Typography variant="subtitle2">{shift.bills}</Typography></Box>
        <Box><Typography variant="caption" color="text.secondary">Sales</Typography><Typography variant="subtitle2">{money(shift.sales_total)}</Typography></Box>
        <Box><Typography variant="caption" color="text.secondary">Drawer</Typography><Typography variant="subtitle2">{money(shift.expected_cash)}</Typography></Box>
      </Stack>
    </Card>
  );
}

function CustomerPanel({ customer, onChange }: { customer: Customer | null; onChange: (c: Customer | null) => void }) {
  const theme = useTheme();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const act = useAction();

  const lookup = () =>
    act.run(async () => {
      const found = await api.get<Customer[]>(`/customers${qs({ phone: phone.trim() })}`);
      if (found.length) {
        onChange(found[0]);
        setPhone("");
      } else setCreating(true);
    });

  const create = () =>
    act.run(async () => {
      const c = await api.post<Customer>("/customers", { phone: phone.trim(), name: name.trim() || null });
      onChange(c);
      setCreating(false);
      setPhone("");
      setName("");
    });

  if (customer)
    return (
      <Card>
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 2 }}>
          <Avatar sx={{ bgcolor: alpha(theme.palette.secondary.main, 0.15), color: "secondary.main" }}><PersonRoundedIcon /></Avatar>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography fontWeight={600} noWrap>{customer.name || "Customer"}</Typography>
            <Typography variant="caption" color="text.secondary">{customer.phone} · {customer.loyalty_points} pts · {money(customer.store_credit)} credit</Typography>
          </Box>
          <Button size="small" color="inherit" onClick={() => onChange(null)}>Remove</Button>
        </Stack>
      </Card>
    );

  return (
    <Card>
      <CardContent sx={{ p: 2, "&:last-child": { pb: 2 } }}>
        <Stack direction="row" spacing={1}>
          <TextField
            fullWidth
            placeholder="Customer phone (optional)"
            value={phone}
            onChange={(e) => { setPhone(e.target.value); setCreating(false); }}
            onKeyDown={(e) => e.key === "Enter" && phone.trim() && lookup()}
            slotProps={{ htmlInput: { "aria-label": "Customer phone", inputMode: "tel" }, input: { startAdornment: <InputAdornment position="start"><PersonRoundedIcon fontSize="small" /></InputAdornment> } }}
          />
          <Button variant="outlined" disabled={!phone.trim() || act.busy} onClick={lookup} startIcon={<SearchRoundedIcon />}>Find</Button>
        </Stack>
        {creating && (
          <Stack spacing={1} sx={{ mt: 1.5 }}>
            <Typography variant="caption" color="text.secondary">No customer with that phone. Add them?</Typography>
            <Stack direction="row" spacing={1}>
              <TextField fullWidth placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { "aria-label": "New customer name" } }} />
              <Button variant="contained" onClick={create} disabled={act.busy} startIcon={<PersonAddAltRoundedIcon />}>Add</Button>
            </Stack>
          </Stack>
        )}
        <Alert>{act.error}</Alert>
      </CardContent>
    </Card>
  );
}

const METHODS = ["CASH", "CARD", "UPI", "POINTS", "CREDIT"] as const;
const METHOD_LABEL: Record<string, string> = { CASH: "Cash", CARD: "Card", UPI: "UPI", POINTS: "Loyalty points", CREDIT: "Store credit" };

function PayDialog({ quote, cart, customer, onClose, onDone }: { quote: Quote; cart: any; customer: Customer | null; onClose: () => void; onDone: (sale: any) => void }) {
  const total = Number(quote.grand_total);
  const [payments, setPayments] = useState<{ method: string; amount: string; reference: string }[]>([{ method: "CASH", amount: total.toFixed(2), reference: "" }]);
  const [tendered, setTendered] = useState("");
  const [pin, setPin] = useState("");
  // One idempotency key per payment attempt: a retry after a network drop cannot sell twice.
  const key = useRef(newKey());
  const act = useAction();

  const paid = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const remaining = Math.round((total - paid) * 100) / 100;
  const cash = payments.filter((p) => p.method === "CASH").reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const change = tendered ? Number(tendered) - cash : 0;
  const set = (i: number, patch: any) => setPayments((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  const submit = () =>
    act.run(async () => {
      const sale = await api.post("/sales", {
        ...cart,
        payments: payments.filter((p) => Number(p.amount) > 0).map((p) => ({ method: p.method, amount: Number(p.amount).toFixed(2), reference: p.reference || null })),
        override_pin: pin || null,
      }, { "Idempotency-Key": key.current });
      onDone(sale);
    });

  return (
    <Modal
      title="Take payment"
      onClose={onClose}
      actions={
        <>
          <Button color="inherit" onClick={onClose}>Back</Button>
          <Button variant="contained" size="large" disabled={act.busy || remaining !== 0 || (quote.needs_override && pin.length !== 6)} onClick={submit}>
            {act.busy ? "Recording…" : `Complete sale`}
          </Button>
        </>
      }
    >
      <Box sx={{ textAlign: "center", py: 1.5, mb: 2, borderRadius: 3, bgcolor: "action.hover" }}>
        <Typography variant="caption" color="text.secondary">Amount due</Typography>
        <Typography variant="h3" fontWeight={700} sx={{ fontVariantNumeric: "tabular-nums" }}>{money(total)}</Typography>
      </Box>
      <Stack spacing={1.5}>
        {payments.map((p, i) => (
          <Stack direction="row" spacing={1} key={i} alignItems="flex-start">
            <TextField select value={p.method} onChange={(e) => set(i, { method: e.target.value })} sx={{ width: 170 }} slotProps={{ htmlInput: { "aria-label": "Payment method" } }}>
              {METHODS.filter((m) => customer || (m !== "POINTS" && m !== "CREDIT")).map((m) => <MenuItem key={m} value={m}>{METHOD_LABEL[m]}</MenuItem>)}
            </TextField>
            <TextField type="number" value={p.amount} onChange={(e) => set(i, { amount: e.target.value })} sx={{ flex: 1 }}
              slotProps={{ htmlInput: { step: "0.01", min: 0, "aria-label": "Amount" }, input: { startAdornment: <InputAdornment position="start">₹</InputAdornment> } }} />
            {(p.method === "CARD" || p.method === "UPI") && (
              <TextField placeholder="Ref" value={p.reference} onChange={(e) => set(i, { reference: e.target.value })} sx={{ width: 110 }} slotProps={{ htmlInput: { "aria-label": "Reference" } }} />
            )}
            {payments.length > 1 && <IconButton onClick={() => setPayments((ps) => ps.filter((_, j) => j !== i))} aria-label="Remove payment"><DeleteOutlineRoundedIcon /></IconButton>}
          </Stack>
        ))}
      </Stack>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.5 }}>
        <Button startIcon={<AddRoundedIcon />} onClick={() => setPayments((ps) => [...ps, { method: "CARD", amount: Math.max(remaining, 0).toFixed(2), reference: "" }])}>Split payment</Button>
        <Chip color={remaining === 0 ? "success" : "warning"} variant="outlined" label={remaining === 0 ? "Fully covered" : `${money(remaining)} left`} />
      </Stack>
      {customer && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>{customer.name || "Customer"} has {customer.loyalty_points} points (1 point = ₹1) and {money(customer.store_credit)} store credit.</Typography>}
      {cash > 0 && (
        <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 2.5 }}>
          <TextField label="Cash tendered" type="number" value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder={cash.toFixed(2)} sx={{ flex: 1 }}
            slotProps={{ input: { startAdornment: <InputAdornment position="start">₹</InputAdornment> } }} />
          <Box sx={{ textAlign: "right", minWidth: 140 }}>
            <Typography variant="caption" color="text.secondary">Change due</Typography>
            <Typography variant="h5" color={change < 0 ? "error.main" : "success.main"}>{tendered ? money(Math.max(change, 0)) : "—"}</Typography>
          </Box>
        </Stack>
      )}
      {quote.needs_override && (
        <TextField label="Manager PIN" type="password" value={pin} onChange={(e) => setPin(e.target.value)} fullWidth sx={{ mt: 2.5 }}
          helperText="Needed because a discount is above your limit" slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 6 } }} />
      )}
      <Alert>{act.error}</Alert>
    </Modal>
  );
}

export function Receipt({ sale, onClose }: { sale: any; onClose: () => void }) {
  return (
    <Modal
      title={`Sale complete · Bill ${sale.outlet_code}-${sale.bill_no}`}
      onClose={onClose}
      actions={
        <>
          <Button startIcon={<PrintRoundedIcon />} onClick={() => window.print()}>Print</Button>
          <Button variant="contained" autoFocus onClick={onClose}>Next customer</Button>
        </>
      }
    >
      <Box id="receipt" sx={{ fontFamily: "ui-monospace, Menlo, monospace", fontSize: 13, border: 1, borderColor: "divider", borderStyle: "dashed", borderRadius: 2, p: 2.5, maxWidth: 380, mx: "auto" }}>
        <Box sx={{ textAlign: "center", mb: 1.5 }}>
          <Typography fontWeight={700} fontFamily="inherit">{sale.outlet_name}</Typography>
          <Typography variant="caption" fontFamily="inherit" display="block">{sale.outlet_address}</Typography>
          <Typography variant="caption" fontFamily="inherit" display="block">Tax reg. {sale.outlet_tax_reg_no}</Typography>
          <Typography variant="caption" fontFamily="inherit" display="block">Bill {sale.outlet_code}-{sale.bill_no} · {when(sale.created_at)} · {sale.cashier}</Typography>
        </Box>
        {sale.items.map((it: any) => (
          <Stack key={it.sale_item_id} direction="row" justifyContent="space-between" sx={{ py: 0.5 }}>
            <Box>
              <Typography fontFamily="inherit" fontSize="inherit">{it.name}</Typography>
              <Typography variant="caption" fontFamily="inherit" color="text.secondary">{qty(it.qty)} × {money(it.unit_price)}{Number(it.discount) > 0 && ` − ${money(it.discount)}`}</Typography>
            </Box>
            <Typography fontFamily="inherit" fontSize="inherit">{money(it.line_total)}</Typography>
          </Stack>
        ))}
        <Divider sx={{ my: 1, borderStyle: "dashed" }} />
        {[["Subtotal", money(sale.subtotal)], ["Discount", `−${money(sale.discount_total)}`], ["Tax", money(sale.tax_total)]].map(([l, v]) => (
          <Stack key={l} direction="row" justifyContent="space-between"><span>{l}</span><span>{v}</span></Stack>
        ))}
        <Stack direction="row" justifyContent="space-between" sx={{ fontWeight: 700, fontSize: 15, my: 0.5 }}><span>Total</span><span>{money(sale.grand_total)}</span></Stack>
        {sale.payments.map((p: any, i: number) => (
          <Fragment key={i}>
            <Stack direction="row" justifyContent="space-between"><span>{p.method}{p.reference ? ` (${p.reference})` : ""}</span><span>{money(p.amount)}</span></Stack>
          </Fragment>
        ))}
        {sale.customer_name && <Typography variant="caption" fontFamily="inherit" display="block" textAlign="center" sx={{ mt: 1.5 }}>{sale.customer_name} · earned {sale.points_earned} points</Typography>}
        <Typography variant="caption" fontFamily="inherit" display="block" textAlign="center" sx={{ mt: 1 }}>Thank you!</Typography>
      </Box>
    </Modal>
  );
}

function HeldBills({ onClose, onResume, hasCart }: { onClose: () => void; onResume: (id: number) => void; hasCart: boolean }) {
  const held = useLoad(() => api.get("/sales/held"), []);
  const act = useAction();
  return (
    <Modal title="Held bills" onClose={onClose} wide>
      {hasCart && <Alert kind="info">Hold or clear the current bill before resuming another.</Alert>}
      <Table
        rows={held.data}
        empty="No bills on hold"
        rowKey={(r) => r.sale_id}
        cols={[
          { key: "created_at", label: "Held at", render: (r) => when(r.created_at) },
          { key: "username", label: "By" },
          { key: "customer_name", label: "Customer" },
          { key: "lines", label: "Lines", num: true },
          { key: "grand_total", label: "Total", num: true, render: (r) => money(r.grand_total) },
          {
            key: "act", label: "", num: true, render: (r) => (
              <Stack direction="row" spacing={1} justifyContent="flex-end">
                <Button size="small" variant="contained" disabled={hasCart || act.busy} onClick={() => act.run(() => Promise.resolve(onResume(r.sale_id)))}>Resume</Button>
                <Button size="small" color="error" disabled={act.busy} onClick={() => act.run(async () => { await api.post(`/sales/${r.sale_id}/void`); held.reload(); })}>Void</Button>
              </Stack>
            ),
          },
        ]}
      />
      <Alert>{act.error || held.error}</Alert>
    </Modal>
  );
}
