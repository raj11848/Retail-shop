import AssignmentReturnRoundedIcon from "@mui/icons-material/AssignmentReturnRounded";
import ReceiptLongRoundedIcon from "@mui/icons-material/ReceiptLongRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import {
  Box, Button, Checkbox, Chip, Grid2 as Grid, InputAdornment, MenuItem, Stack, Table as MuiTable, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Typography,
} from "@mui/material";
import { useState } from "react";
import { api, qs } from "../api";
import { can, useAuth } from "../auth";
import { Alert, money, PageHeader, qty, Section, Table, today, useAction, useLoad, when } from "../ui";

type Pick = { qty: number; restock: boolean };

export default function Returns() {
  const { user } = useAuth();
  const [billNo, setBillNo] = useState("");
  const [sale, setSale] = useState<any>(null);
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [method, setMethod] = useState("CASH");
  const [reason, setReason] = useState("");
  const [pin, setPin] = useState("");
  const [done, setDone] = useState<any>(null);
  const find = useAction();
  const save = useAction();
  const recent = useLoad(() => api.get(`/returns${qs({ on: today() })}`), [done]);

  const lookup = () =>
    find.run(async () => {
      setDone(null);
      const found = await api.get(`/sales${qs({ bill_no: billNo.trim() })}`);
      if (!found.length) throw new Error(`No completed bill ${billNo} at this outlet`);
      const s = await api.get(`/sales/${found[0].sale_id}`);
      setSale(s);
      setPicks({});
      setMethod(["CASH", "CARD", "UPI"].includes(s.payments[0]?.method) ? s.payments[0].method : "CASH");
    });

  const lines = Object.entries(picks).filter(([, p]) => p.qty > 0);
  const refund = sale
    ? lines.reduce((s, [id, p]) => {
        const it = sale.items.find((i: any) => i.sale_item_id === Number(id));
        return s + (Number(it.line_total) * p.qty) / Number(it.qty);
      }, 0)
    : 0;

  const submit = () =>
    save.run(async () => {
      const r = await api.post("/returns", {
        sale_id: sale.sale_id, refund_method: method, reason: reason || null, override_pin: pin || null,
        lines: lines.map(([id, p]) => ({ sale_item_id: Number(id), qty: p.qty, restock: p.restock })),
      });
      setDone(r);
      setSale(null);
      setBillNo("");
      setPin("");
      setReason("");
    });

  return (
    <Box>
      <PageHeader title="Returns & exchanges" subtitle="Find the original bill, pick what comes back, and refund it." />
      <Section>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <TextField
            placeholder="Bill number, e.g. 1042"
            value={billNo}
            onChange={(e) => setBillNo(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && billNo && lookup()}
            autoFocus
            sx={{ maxWidth: 360, flex: 1 }}
            slotProps={{ htmlInput: { inputMode: "numeric", "aria-label": "Bill number" }, input: { startAdornment: <InputAdornment position="start"><ReceiptLongRoundedIcon fontSize="small" /></InputAdornment> } }}
          />
          <Button variant="contained" startIcon={<SearchRoundedIcon />} disabled={!billNo || find.busy} onClick={lookup}>Find bill</Button>
        </Stack>
        <Alert>{find.error}</Alert>
        {done && (
          <Alert kind="ok" onClose={() => setDone(null)}>
            Return #{done.return_no} recorded: refund {money(done.total)} by {done.refund_method === "CREDIT" ? "store credit" : done.refund_method.toLowerCase()}
            {done.points_reversed ? `, ${done.points_reversed} loyalty points reversed` : ""}.
          </Alert>
        )}
      </Section>

      {sale && (
        <Section
          title={`Bill ${sale.outlet_code}-${sale.bill_no}`}
          subtitle={`${when(sale.created_at)} · ${sale.customer_name || "Walk-in customer"} · paid by ${sale.payments.map((p: any) => `${p.method} ${money(p.amount)}`).join(", ")}`}
          action={<Chip label={money(sale.grand_total)} color="primary" variant="outlined" />}
        >
          <TableContainer sx={{ border: 1, borderColor: "divider", borderRadius: 3, mb: 3 }}>
            <MuiTable size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Item</TableCell><TableCell align="right">Sold</TableCell><TableCell align="right">Returned</TableCell>
                  <TableCell align="right">Line total</TableCell><TableCell align="right">Return qty</TableCell><TableCell align="center">Restock</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {sale.items.map((it: any) => {
                  const left = Number(it.qty) - Number(it.returned_qty);
                  const p = picks[it.sale_item_id] || { qty: 0, restock: true };
                  return (
                    <TableRow key={it.sale_item_id} hover>
                      <TableCell><Typography fontWeight={600} variant="body2">{it.name}</Typography><Typography variant="caption" color="text.secondary">{it.sku}</Typography></TableCell>
                      <TableCell align="right">{qty(it.qty)}</TableCell>
                      <TableCell align="right">{Number(it.returned_qty) ? <Chip size="small" label={qty(it.returned_qty)} /> : "—"}</TableCell>
                      <TableCell align="right">{money(it.line_total)}</TableCell>
                      <TableCell align="right">
                        <TextField type="number" value={p.qty} disabled={left <= 0} sx={{ width: 90 }}
                          onChange={(e) => setPicks({ ...picks, [it.sale_item_id]: { ...p, qty: Math.min(Math.max(Number(e.target.value) || 0, 0), left) } })}
                          slotProps={{ htmlInput: { min: 0, max: left, step: "any", style: { textAlign: "right" }, "aria-label": `Return quantity for ${it.name}` } }} />
                      </TableCell>
                      <TableCell align="center">
                        <Checkbox checked={p.restock} onChange={(e) => setPicks({ ...picks, [it.sale_item_id]: { ...p, restock: e.target.checked } })}
                          inputProps={{ "aria-label": `Put ${it.name} back in stock` }} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </MuiTable>
          </TableContainer>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField select label="Refund to" value={method} onChange={(e) => setMethod(e.target.value)} fullWidth>
                <MenuItem value="CASH">Cash</MenuItem>
                <MenuItem value="CARD">Card</MenuItem>
                <MenuItem value="UPI">UPI</MenuItem>
                {sale.customer_id && <MenuItem value="CREDIT">Store credit</MenuItem>}
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Damaged, wrong size…" fullWidth />
            </Grid>
            {!can.manage(user) && (
              <Grid size={{ xs: 12, sm: 4 }}>
                <TextField label="Manager PIN" type="password" value={pin} onChange={(e) => setPin(e.target.value)} fullWidth
                  helperText="Needed past 14 days or above the value limit" slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 6 } }} />
              </Grid>
            )}
          </Grid>
          <Alert>{save.error}</Alert>
          <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={2} sx={{ mt: 2 }}>
            <Typography variant="caption" color="text.secondary" sx={{ maxWidth: 520 }}>
              For an exchange, refund to store credit, then ring up the new items at the till and pay with store credit.
            </Typography>
            <Stack direction="row" spacing={2} alignItems="center">
              <Box textAlign="right">
                <Typography variant="caption" color="text.secondary">Refund</Typography>
                <Typography variant="h6">{money(refund)}</Typography>
              </Box>
              <Button variant="contained" size="large" startIcon={<AssignmentReturnRoundedIcon />} disabled={!lines.length || save.busy} onClick={submit}>Record return</Button>
            </Stack>
          </Stack>
        </Section>
      )}

      <Typography variant="subtitle1" sx={{ mb: 1.5 }}>Today's returns</Typography>
      <Table
        rows={recent.data}
        empty="No returns today"
        cols={[
          { key: "return_no", label: "Return", render: (r) => <Typography variant="body2" fontWeight={600}>#{r.return_no}</Typography> },
          { key: "bill_no", label: "Bill" },
          { key: "created_at", label: "Time", render: (r) => when(r.created_at) },
          { key: "refund_method", label: "Refund", render: (r) => <Chip size="small" variant="outlined" label={r.refund_method === "CREDIT" ? "Store credit" : r.refund_method} /> },
          { key: "total", label: "Amount", num: true, render: (r) => money(r.total) },
          { key: "created_by_name", label: "By" },
          { key: "approved_by_name", label: "Approved by" },
        ]}
      />
    </Box>
  );
}
