import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import SaveRoundedIcon from "@mui/icons-material/SaveRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import SendRoundedIcon from "@mui/icons-material/SendRounded";
import {
  Box, Button, Chip, FormControlLabel, Grid2 as Grid, IconButton, InputAdornment, LinearProgress, MenuItem, Radio, RadioGroup, Stack, Switch,
  Table as MuiTable, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from "@mui/material";
import { ReactNode, useState } from "react";
import { api, qs } from "../api";
import { can, useAuth } from "../auth";
import { Alert, compactMoney, Modal, money, PageHeader, ProductHit, ProductSearch, qty, Section, StatCard, StatusChip, Table, Tabs, useAction, useLoad, when } from "../ui";

export default function Inventory() {
  const [tab, setTab] = useState("stock");
  return (
    <Box>
      <PageHeader title="Inventory" subtitle="Stock on hand, counts and adjustments, and transfers between outlets." />
      <Tabs tabs={[["stock", "Stock on hand"], ["count", "Count or adjust"], ["transfers", "Transfers"]]} value={tab} onChange={setTab} />
      {tab === "stock" && <Stock />}
      {tab === "count" && <Adjust />}
      {tab === "transfers" && <Transfers />}
    </Box>
  );
}

function StockBar({ onHand, level }: { onHand: number; level: number }) {
  const pct = level > 0 ? Math.min((onHand / (level * 3)) * 100, 100) : 100;
  const low = onHand <= level;
  return (
    <Stack spacing={0.5} sx={{ minWidth: 120 }}>
      <Stack direction="row" justifyContent="space-between">
        <Typography variant="body2" fontWeight={600} color={low ? "warning.main" : "text.primary"}>{qty(onHand)}</Typography>
        {low && <Chip size="small" color="warning" label="Low" sx={{ height: 18, fontSize: 11 }} />}
      </Stack>
      <LinearProgress variant="determinate" value={pct} color={onHand === 0 ? "error" : low ? "warning" : "success"} sx={{ height: 6, borderRadius: 3 }} />
    </Stack>
  );
}

function Stock() {
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [low, setLow] = useState(false);
  const [open, setOpen] = useState<any>(null);
  const list = useLoad(() => api.get(`/inventory${qs({ q: term, low_stock: low || undefined })}`), [term, low]);
  const rows: any[] = list.data || [];
  const value = rows.reduce((s, r) => s + Number(r.stock_value), 0);
  const lowCount = rows.filter((r) => r.is_low).length;
  const outCount = rows.filter((r) => Number(r.qty_on_hand) === 0).length;

  return (
    <>
      <Grid container spacing={2.5} sx={{ mb: 3 }}>
        <Grid size={{ xs: 6, md: 3 }}><StatCard label="Products" value={rows.length} /></Grid>
        <Grid size={{ xs: 6, md: 3 }}><StatCard label="Stock value at cost" value={compactMoney(value)} color="secondary" /></Grid>
        <Grid size={{ xs: 6, md: 3 }}><StatCard label="Low stock" value={lowCount} color="warning" /></Grid>
        <Grid size={{ xs: 6, md: 3 }}><StatCard label="Out of stock" value={outCount} color="error" /></Grid>
      </Grid>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ sm: "center" }} sx={{ mb: 2.5 }}>
        <TextField placeholder="Search name, SKU or barcode" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setTerm(q)}
          sx={{ maxWidth: 420 }} fullWidth
          slotProps={{ htmlInput: { "aria-label": "Search stock" }, input: { startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> } }} />
        <FormControlLabel control={<Switch checked={low} onChange={(e) => setLow(e.target.checked)} />} label="Low stock only" />
      </Stack>
      <Alert>{list.error}</Alert>
      <Table
        rows={list.data}
        rowKey={(r) => r.product_id}
        onRow={setOpen}
        cols={[
          { key: "name", label: "Product", render: (r) => <Box><Typography variant="body2" fontWeight={600}>{r.name}</Typography><Typography variant="caption" color="text.secondary">{r.sku}</Typography></Box> },
          { key: "category", label: "Category", render: (r) => <Chip size="small" variant="outlined" label={r.category || "—"} /> },
          { key: "qty_on_hand", label: "On hand", render: (r) => <StockBar onHand={Number(r.qty_on_hand)} level={Number(r.reorder_level)} /> },
          { key: "reorder_level", label: "Reorder at", num: true, render: (r) => qty(r.reorder_level) },
          { key: "reorder_qty", label: "Reorder qty", num: true, render: (r) => qty(r.reorder_qty) },
          { key: "stock_value", label: "Value at cost", num: true, render: (r) => money(r.stock_value) },
        ]}
      />
      {open && <ProductStock item={open} manager={can.manage(user)} onClose={() => { setOpen(null); list.reload(); }} />}
    </>
  );
}

function ProductStock({ item, manager, onClose }: { item: any; manager: boolean; onClose: () => void }) {
  const moves = useLoad(() => api.get(`/inventory/${item.product_id}/movements`), [item.product_id]);
  const [lvl, setLvl] = useState({ reorder_level: item.reorder_level, reorder_qty: item.reorder_qty });
  const [saved, setSaved] = useState(false);
  const act = useAction();
  return (
    <Modal title={item.name} onClose={onClose} wide>
      <Stack direction="row" spacing={1} sx={{ mb: 2.5 }}>
        <Chip label={`${qty(item.qty_on_hand)} ${item.unit} on hand`} color={item.is_low ? "warning" : "success"} />
        <Chip label={item.sku} variant="outlined" />
        <Chip label={`${money(item.stock_value)} at cost`} variant="outlined" />
      </Stack>
      {manager && (
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems={{ sm: "center" }} sx={{ mb: 2 }}>
          <TextField label="Reorder level" type="number" value={lvl.reorder_level} onChange={(e) => setLvl({ ...lvl, reorder_level: e.target.value })} />
          <TextField label="Reorder quantity" type="number" value={lvl.reorder_qty} onChange={(e) => setLvl({ ...lvl, reorder_qty: e.target.value })} />
          <Button variant="outlined" startIcon={<SaveRoundedIcon />} disabled={act.busy}
            onClick={() => act.run(async () => { await api.patch(`/inventory/${item.product_id}`, lvl); setSaved(true); })}>Save levels</Button>
          {saved && <Typography variant="caption" color="success.main">Saved</Typography>}
        </Stack>
      )}
      <Alert>{act.error}</Alert>
      <Typography variant="subtitle1" sx={{ mb: 1.5 }}>Stock movements</Typography>
      <Table
        dense
        maxHeight={420}
        rows={moves.data}
        rowKey={(r) => r.movement_id}
        cols={[
          { key: "created_at", label: "When", render: (r) => when(r.created_at) },
          { key: "movement_type", label: "Type", render: (r) => <Chip size="small" variant="outlined" label={r.movement_type.replace("_", " ").toLowerCase()} /> },
          { key: "qty_change", label: "Change", num: true, render: (r) => <Typography variant="body2" fontWeight={600} color={Number(r.qty_change) < 0 ? "error.main" : "success.main"}>{Number(r.qty_change) > 0 ? "+" : ""}{qty(r.qty_change)}</Typography> },
          { key: "running_qty", label: "Balance", num: true, render: (r) => qty(r.running_qty) },
          { key: "ref", label: "Reference", render: (r) => `${r.ref_type.replace("_", " ")} #${r.ref_id}` },
          { key: "batch_no", label: "Batch" },
          { key: "username", label: "By" },
        ]}
      />
    </Modal>
  );
}

export function LineTable({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <TableContainer sx={{ border: 1, borderColor: "divider", borderRadius: 3, my: 2 }}>
      <MuiTable size="small">
        <TableHead><TableRow>{head.map((h, i) => <TableCell key={i} align={i === 0 ? "left" : "right"}>{h}</TableCell>)}</TableRow></TableHead>
        <TableBody>{children}</TableBody>
      </MuiTable>
    </TableContainer>
  );
}

type AdjLine = { product: ProductHit; value: string };

function Adjust() {
  const { user } = useAuth();
  const [mode, setMode] = useState<"count" | "adjust">("count");
  const [reason, setReason] = useState("DAMAGE");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<AdjLine[]>([]);
  const [pin, setPin] = useState("");
  const [result, setResult] = useState<any>(null);
  const act = useAction();
  const history = useLoad(() => api.get("/stock-adjustments"), [result]);

  const submit = () =>
    act.run(async () => {
      const r = await api.post("/stock-adjustments", {
        reason: mode === "count" ? "COUNT" : reason, note: note || null, override_pin: pin || null,
        lines: lines.map((l) => (mode === "count" ? { product_id: l.product.product_id, counted_qty: Number(l.value) } : { product_id: l.product.product_id, qty_change: Number(l.value) })),
      });
      setResult(r);
      setLines([]);
      setPin("");
      setNote("");
    });

  return (
    <>
      <Section title={mode === "count" ? "Stock count" : "Stock adjustment"} subtitle={mode === "count" ? "Enter what is on the shelf; the system works out the variance." : "Record damage, theft or expiry as a change in units."}>
        <RadioGroup row value={mode} onChange={(e) => setMode(e.target.value as any)} sx={{ mb: 2 }}>
          <FormControlLabel value="count" control={<Radio />} label="Stock count" />
          <FormControlLabel value="adjust" control={<Radio />} label="Adjustment" />
        </RadioGroup>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <ProductSearch placeholder="Add product" onPick={(p) => setLines((ls) => (ls.some((l) => l.product.product_id === p.product_id) ? ls : [...ls, { product: p, value: "" }]))} />
          {mode === "adjust" && (
            <TextField select label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="DAMAGE">Damage</MenuItem><MenuItem value="THEFT">Theft</MenuItem><MenuItem value="EXPIRY">Expiry</MenuItem><MenuItem value="OTHER">Other</MenuItem>
            </TextField>
          )}
        </Stack>
        {lines.length > 0 && (
          <LineTable head={["Product", "System qty", mode === "count" ? "Counted" : "Change (− removes)", "Variance", ""]}>
            {lines.map((l, i) => {
              const sys = Number(l.product.qty_on_hand ?? 0);
              const variance = l.value === "" ? null : mode === "count" ? Number(l.value) - sys : Number(l.value);
              return (
                <TableRow key={l.product.product_id}>
                  <TableCell><Typography variant="body2" fontWeight={600}>{l.product.name}</Typography><Typography variant="caption" color="text.secondary">{l.product.sku}</Typography></TableCell>
                  <TableCell align="right">{qty(sys)}</TableCell>
                  <TableCell align="right">
                    <TextField type="number" value={l.value} sx={{ width: 110 }} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                      slotProps={{ htmlInput: { step: "any", style: { textAlign: "right" }, "aria-label": `Quantity for ${l.product.name}` } }} />
                  </TableCell>
                  <TableCell align="right">{variance == null ? "—" : <Chip size="small" variant="outlined" color={variance < 0 ? "error" : variance > 0 ? "success" : "default"} label={`${variance > 0 ? "+" : ""}${qty(variance)}`} />}</TableCell>
                  <TableCell align="right" padding="checkbox"><IconButton onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line"><DeleteOutlineRoundedIcon /></IconButton></TableCell>
                </TableRow>
              );
            })}
          </LineTable>
        )}
        <Grid container spacing={2} sx={{ mt: 1 }}>
          <Grid size={{ xs: 12, sm: 6 }}><TextField label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Shelf, aisle or reason" fullWidth /></Grid>
          {!can.manage(user) && (
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField label="Manager PIN" type="password" value={pin} onChange={(e) => setPin(e.target.value)} fullWidth helperText="Needed when a variance is over 2% and 5 units" slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 6 } }} />
            </Grid>
          )}
        </Grid>
        <Alert>{act.error}</Alert>
        {result && <Alert kind="ok" onClose={() => setResult(null)}>{result.adjustment_id ? `Saved adjustment #${result.adjustment_id}: ${result.lines} product(s) changed.` : result.message}</Alert>}
        <Button variant="contained" sx={{ mt: 1 }} startIcon={<SaveRoundedIcon />} disabled={!lines.length || lines.some((l) => l.value === "") || act.busy} onClick={submit}>Save</Button>
      </Section>
      <Typography variant="subtitle1" sx={{ mb: 1.5 }}>Recent adjustments</Typography>
      <Table
        rows={history.data}
        cols={[
          { key: "adjustment_id", label: "#" },
          { key: "created_at", label: "When", render: (r) => when(r.created_at) },
          { key: "reason", label: "Reason", render: (r) => <Chip size="small" variant="outlined" label={r.reason.toLowerCase()} /> },
          { key: "lines", label: "Products", num: true },
          { key: "note", label: "Note" },
          { key: "created_by_name", label: "By" },
          { key: "approved_by_name", label: "Approved by" },
        ]}
      />
    </>
  );
}

function Transfers() {
  const { outlets, outletId } = useAuth();
  const list = useLoad(() => api.get("/stock-transfers"), []);
  const [to, setTo] = useState<number | "">("");
  const [lines, setLines] = useState<{ product: ProductHit; qty: string }[]>([]);
  const act = useAction();

  const send = () =>
    act.run(async () => {
      await api.post("/stock-transfers", { to_outlet_id: to, lines: lines.map((l) => ({ product_id: l.product.product_id, qty: Number(l.qty) })) });
      setLines([]);
      list.reload();
    });

  return (
    <>
      <Section title="Send stock to another outlet">
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <TextField select label="To outlet" value={to} onChange={(e) => setTo(Number(e.target.value) || "")} sx={{ minWidth: 240 }}>
            {outlets.filter((o) => o.outlet_id !== outletId && o.is_active).map((o) => <MenuItem key={o.outlet_id} value={o.outlet_id}>{o.code} · {o.name}</MenuItem>)}
          </TextField>
          <ProductSearch placeholder="Add product to send" onPick={(p) => setLines((ls) => [...ls, { product: p, qty: "1" }])} />
        </Stack>
        {lines.length > 0 && (
          <LineTable head={["Product", "On hand", "Send", ""]}>
            {lines.map((l, i) => (
              <TableRow key={i}>
                <TableCell><Typography variant="body2" fontWeight={600}>{l.product.name}</Typography></TableCell>
                <TableCell align="right">{qty(l.product.qty_on_hand)}</TableCell>
                <TableCell align="right">
                  <TextField type="number" value={l.qty} sx={{ width: 100 }} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))}
                    slotProps={{ htmlInput: { min: 0, step: "any", style: { textAlign: "right" }, "aria-label": "Quantity" } }} />
                </TableCell>
                <TableCell align="right" padding="checkbox"><IconButton onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove"><DeleteOutlineRoundedIcon /></IconButton></TableCell>
              </TableRow>
            ))}
          </LineTable>
        )}
        <Alert>{act.error}</Alert>
        <Button variant="contained" sx={{ mt: 1 }} startIcon={<SendRoundedIcon />} disabled={!to || !lines.length || act.busy} onClick={send}>Send transfer</Button>
      </Section>
      <Table
        rows={list.data}
        rowKey={(r) => r.transfer_id}
        empty="No transfers yet"
        cols={[
          { key: "transfer_id", label: "#" },
          { key: "sent_at", label: "Sent", render: (r) => when(r.sent_at) },
          { key: "route", label: "Route", render: (r) => <Typography variant="body2" fontWeight={600}>{r.from_code} → {r.to_code}</Typography> },
          { key: "items", label: "Items", render: (r) => r.items.map((i: any) => `${i.name} × ${qty(i.qty)}`).join(", ") },
          { key: "status", label: "Status", render: (r) => <StatusChip status={r.status} /> },
          {
            key: "act", label: "", num: true, render: (r) => r.status === "SENT" && r.to_outlet_id === outletId
              ? <Button size="small" variant="contained" onClick={() => act.run(async () => { await api.post(`/stock-transfers/${r.transfer_id}/receive`); list.reload(); })}>Receive</Button>
              : null,
          },
        ]}
      />
    </>
  );
}
