import AutoFixHighRoundedIcon from "@mui/icons-material/AutoFixHighRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import InventoryRoundedIcon from "@mui/icons-material/InventoryRounded";
import SendRoundedIcon from "@mui/icons-material/SendRounded";
import { Box, Button, Grid2 as Grid, IconButton, InputAdornment, MenuItem, Stack, TableCell, TableRow, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { api } from "../api";
import { Alert, Modal, money, PageHeader, ProductHit, ProductSearch, Section, StatusChip, Table, Tabs, useAction, useLoad, when } from "../ui";
import { LineTable } from "./Inventory";

type POLine = { product_id: number; name: string; sku: string; qty_ordered: string; unit_cost: string };
type GRLine = { product_id: number; name: string; qty: string; unit_cost: string; batch_no: string; expiry_date: string; is_batch_tracked: boolean };

const numCell = (value: string, onChange: (v: string) => void, label: string, money_ = false) => (
  <TextField type="number" value={value} onChange={(e) => onChange(e.target.value)} sx={{ width: money_ ? 130 : 100 }}
    slotProps={{ htmlInput: { min: 0, step: money_ ? "0.01" : "any", style: { textAlign: "right" }, "aria-label": label }, input: money_ ? { startAdornment: <InputAdornment position="start">₹</InputAdornment> } : undefined }} />
);

export default function Purchasing() {
  const [tab, setTab] = useState("orders");
  const [receiving, setReceiving] = useState<any>(null);
  return (
    <Box>
      <PageHeader title="Purchasing & receiving" subtitle="Order from suppliers and receive deliveries into stock." />
      <Tabs tabs={[["orders", "Purchase orders"], ["new", "New order"], ["receive", "Receive without PO"], ["receipts", "Goods receipts"]]} value={tab} onChange={setTab} />
      {tab === "orders" && <Orders onReceive={setReceiving} />}
      {tab === "new" && <NewOrder onDone={() => setTab("orders")} />}
      {tab === "receive" && <Section><Receive po={null} onDone={() => setTab("receipts")} /></Section>}
      {tab === "receipts" && <Receipts />}
      {receiving && (
        <Modal title={`Receive PO #${receiving.po_id} · ${receiving.supplier_name}`} onClose={() => setReceiving(null)} wide>
          <Receive po={receiving} onDone={() => setReceiving(null)} />
        </Modal>
      )}
    </Box>
  );
}

function Orders({ onReceive }: { onReceive: (po: any) => void }) {
  const list = useLoad(() => api.get("/purchase-orders"), []);
  const act = useAction();
  return (
    <>
      <Alert>{list.error || act.error}</Alert>
      <Table
        rows={list.data}
        rowKey={(r) => r.po_id}
        empty="No purchase orders yet"
        cols={[
          { key: "po_id", label: "PO", render: (r) => <Typography variant="body2" fontWeight={600}>#{r.po_id}</Typography> },
          { key: "ordered_at", label: "Created", render: (r) => when(r.ordered_at) },
          { key: "supplier_name", label: "Supplier" },
          { key: "expected_at", label: "Expected" },
          { key: "total", label: "Total", num: true, render: (r) => money(r.total) },
          { key: "status", label: "Status", render: (r) => <StatusChip status={r.status} /> },
          {
            key: "act", label: "", num: true, render: (r) => (
              <Stack direction="row" spacing={1} justifyContent="flex-end">
                {r.status === "DRAFT" && <Button size="small" variant="outlined" startIcon={<SendRoundedIcon />} onClick={() => act.run(async () => { await api.post(`/purchase-orders/${r.po_id}/send`); list.reload(); })}>Mark sent</Button>}
                {(r.status === "SENT" || r.status === "PARTIAL") && (
                  <Button size="small" variant="contained" startIcon={<InventoryRoundedIcon />} onClick={() => act.run(async () => onReceive(await api.get(`/purchase-orders/${r.po_id}`)))}>Receive</Button>
                )}
              </Stack>
            ),
          },
        ]}
      />
    </>
  );
}

function NewOrder({ onDone }: { onDone: () => void }) {
  const suppliers = useLoad(() => api.get("/suppliers"), []);
  const [supplier, setSupplier] = useState<number | "">("");
  const [expected, setExpected] = useState("");
  const [lines, setLines] = useState<POLine[]>([]);
  const act = useAction();

  const addProduct = (p: ProductHit) =>
    setLines((ls) => (ls.some((l) => l.product_id === p.product_id) ? ls : [...ls, { product_id: p.product_id, name: p.name, sku: p.sku, qty_ordered: "1", unit_cost: String(Number(p.cost_price)) }]));

  const fillLow = () =>
    act.run(async () => {
      const s = await api.post("/purchase-orders/suggest");
      setLines((ls) => {
        const have = new Set(ls.map((l) => l.product_id));
        return [...ls, ...s.filter((x: any) => !have.has(x.product_id)).map((x: any) => ({ product_id: x.product_id, name: x.name, sku: x.sku, qty_ordered: String(Number(x.qty_ordered)), unit_cost: String(Number(x.unit_cost)) }))];
      });
    });

  const set = (i: number, patch: Partial<POLine>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const total = lines.reduce((s, l) => s + Number(l.qty_ordered) * Number(l.unit_cost), 0);
  const save = (send: boolean) =>
    act.run(async () => {
      await api.post("/purchase-orders", {
        supplier_id: supplier, expected_at: expected || null, send,
        lines: lines.map((l) => ({ product_id: l.product_id, qty_ordered: Number(l.qty_ordered), unit_cost: Number(l.unit_cost) })),
      });
      onDone();
    });

  return (
    <Section>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 12, sm: 6, md: 4 }}>
          <TextField select label="Supplier" value={supplier} onChange={(e) => setSupplier(Number(e.target.value) || "")} fullWidth>
            {(suppliers.data || []).filter((s: any) => s.is_active).map((s: any) => <MenuItem key={s.supplier_id} value={s.supplier_id}>{s.name}</MenuItem>)}
          </TextField>
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <TextField label="Expected delivery" type="date" value={expected} onChange={(e) => setExpected(e.target.value)} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
        </Grid>
      </Grid>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
        <ProductSearch placeholder="Add product to order" onPick={addProduct} />
        <Button variant="outlined" startIcon={<AutoFixHighRoundedIcon />} onClick={fillLow} disabled={act.busy}>Add all low-stock items</Button>
      </Stack>
      {lines.length > 0 && (
        <LineTable head={["Product", "Qty", "Unit cost", "Line", ""]}>
          {lines.map((l, i) => (
            <TableRow key={l.product_id}>
              <TableCell><Typography variant="body2" fontWeight={600}>{l.name}</Typography><Typography variant="caption" color="text.secondary">{l.sku}</Typography></TableCell>
              <TableCell align="right">{numCell(l.qty_ordered, (v) => set(i, { qty_ordered: v }), "Quantity")}</TableCell>
              <TableCell align="right">{numCell(l.unit_cost, (v) => set(i, { unit_cost: v }), "Unit cost", true)}</TableCell>
              <TableCell align="right"><Typography variant="body2" fontWeight={600}>{money(Number(l.qty_ordered) * Number(l.unit_cost))}</Typography></TableCell>
              <TableCell align="right" padding="checkbox"><IconButton onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove"><DeleteOutlineRoundedIcon /></IconButton></TableCell>
            </TableRow>
          ))}
        </LineTable>
      )}
      <Alert>{act.error}</Alert>
      <Stack direction={{ xs: "column", sm: "row" }} justifyContent="flex-end" alignItems={{ sm: "center" }} spacing={1.5} sx={{ mt: 2 }}>
        <Typography>Total <b>{money(total)}</b></Typography>
        <Button variant="outlined" disabled={!supplier || !lines.length || act.busy} onClick={() => save(false)}>Save draft</Button>
        <Button variant="contained" startIcon={<SendRoundedIcon />} disabled={!supplier || !lines.length || act.busy} onClick={() => save(true)}>Save & mark sent</Button>
      </Stack>
    </Section>
  );
}

function Receive({ po, onDone }: { po: any; onDone: () => void }) {
  const suppliers = useLoad(() => api.get("/suppliers"), []);
  const [supplier, setSupplier] = useState<number | "">(po?.supplier_id ?? "");
  const [invoice, setInvoice] = useState("");
  const [lines, setLines] = useState<GRLine[]>(() =>
    po ? po.items.filter((i: any) => Number(i.qty_received) < Number(i.qty_ordered)).map((i: any) => ({
      product_id: i.product_id, name: i.name, qty: String(Number(i.qty_ordered) - Number(i.qty_received)), unit_cost: String(Number(i.unit_cost)),
      batch_no: "", expiry_date: "", is_batch_tracked: i.is_batch_tracked,
    })) : []);
  const [done, setDone] = useState<string | null>(null);
  const act = useAction();

  const set = (i: number, patch: Partial<GRLine>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const submit = () =>
    act.run(async () => {
      const r = await api.post("/goods-receipts", {
        po_id: po?.po_id ?? null, supplier_id: po ? null : supplier, supplier_invoice_no: invoice || null,
        lines: lines.filter((l) => Number(l.qty) > 0).map((l) => ({ product_id: l.product_id, qty: Number(l.qty), unit_cost: Number(l.unit_cost), batch_no: l.batch_no || null, expiry_date: l.expiry_date || null })),
      });
      setDone(`Goods receipt #${r.grn_id} saved${r.po_status ? `; purchase order is now ${r.po_status.toLowerCase()}` : ""}.`);
      setLines([]);
      setTimeout(onDone, 900);
    });

  return (
    <Box>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        {!po && (
          <Grid size={{ xs: 12, sm: 6, md: 4 }}>
            <TextField select label="Supplier" value={supplier} onChange={(e) => setSupplier(Number(e.target.value) || "")} fullWidth>
              {(suppliers.data || []).map((s: any) => <MenuItem key={s.supplier_id} value={s.supplier_id}>{s.name}</MenuItem>)}
            </TextField>
          </Grid>
        )}
        <Grid size={{ xs: 12, sm: 6, md: 4 }}><TextField label="Supplier invoice no." value={invoice} onChange={(e) => setInvoice(e.target.value)} fullWidth /></Grid>
      </Grid>
      <ProductSearch placeholder="Scan delivered item" onPick={(p) => {
        const i = lines.findIndex((l) => l.product_id === p.product_id);
        if (i >= 0) set(i, { qty: String(Number(lines[i].qty) + 1) });
        else setLines([...lines, { product_id: p.product_id, name: p.name, qty: "1", unit_cost: String(Number(p.cost_price)), batch_no: "", expiry_date: "", is_batch_tracked: p.is_batch_tracked }]);
      }} />
      {lines.length > 0 && (
        <LineTable head={["Product", "Qty received", "Unit cost", "Batch", "Expiry", ""]}>
          {lines.map((l, i) => (
            <TableRow key={l.product_id}>
              <TableCell><Typography variant="body2" fontWeight={600}>{l.name}</Typography></TableCell>
              <TableCell align="right">{numCell(l.qty, (v) => set(i, { qty: v }), "Quantity")}</TableCell>
              <TableCell align="right">{numCell(l.unit_cost, (v) => set(i, { unit_cost: v }), "Unit cost", true)}</TableCell>
              <TableCell align="right">{l.is_batch_tracked ? <TextField value={l.batch_no} placeholder="Required" sx={{ width: 120 }} onChange={(e) => set(i, { batch_no: e.target.value })} slotProps={{ htmlInput: { "aria-label": "Batch number" } }} /> : "—"}</TableCell>
              <TableCell align="right">{l.is_batch_tracked ? <TextField type="date" value={l.expiry_date} sx={{ width: 160 }} onChange={(e) => set(i, { expiry_date: e.target.value })} slotProps={{ htmlInput: { "aria-label": "Expiry date" } }} /> : "—"}</TableCell>
              <TableCell align="right" padding="checkbox"><IconButton onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove"><DeleteOutlineRoundedIcon /></IconButton></TableCell>
            </TableRow>
          ))}
        </LineTable>
      )}
      <Alert>{act.error}</Alert>
      <Alert kind="ok">{done}</Alert>
      <Button variant="contained" sx={{ mt: 1 }} startIcon={<InventoryRoundedIcon />}
        disabled={(!po && !supplier) || !lines.length || act.busy || lines.some((l) => l.is_batch_tracked && !l.batch_no)} onClick={submit}>
        Save goods receipt
      </Button>
    </Box>
  );
}

function Receipts() {
  const list = useLoad(() => api.get("/goods-receipts"), []);
  return (
    <Table
      rows={list.data}
      empty="Nothing received yet"
      cols={[
        { key: "grn_id", label: "GRN", render: (r) => <Typography variant="body2" fontWeight={600}>#{r.grn_id}</Typography> },
        { key: "received_at", label: "Received", render: (r) => when(r.received_at) },
        { key: "supplier_name", label: "Supplier" },
        { key: "po_id", label: "PO", render: (r) => (r.po_id ? `#${r.po_id}` : "—") },
        { key: "supplier_invoice_no", label: "Invoice" },
        { key: "value", label: "Value", num: true, render: (r) => money(r.value) },
        { key: "received_by_name", label: "By" },
      ]}
    />
  );
}
