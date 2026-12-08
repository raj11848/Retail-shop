import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import { Box, Button, Card, Chip, ListSubheader, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { api, qs } from "../api";
import { Alert, Col, money, PageHeader, qty, Table, today, useAction, useLoad } from "../ui";

const REPORTS: { key: string; label: string; ranged: boolean; group: string }[] = [
  { key: "daily-sales", label: "Daily sales", ranged: true, group: "Sales" },
  { key: "sales-by-payment", label: "Sales by payment type", ranged: true, group: "Sales" },
  { key: "sales-by-category", label: "Sales by category", ranged: true, group: "Sales" },
  { key: "sales-by-cashier", label: "Sales by cashier", ranged: true, group: "Sales" },
  { key: "sales-by-hour", label: "Sales by hour", ranged: true, group: "Sales" },
  { key: "top-products", label: "Top 20 products by margin", ranged: true, group: "Sales" },
  { key: "top-customers", label: "Top 20 customers", ranged: true, group: "Sales" },
  { key: "low-stock", label: "Low stock", ranged: false, group: "Stock" },
  { key: "stock-valuation", label: "Stock valuation", ranged: false, group: "Stock" },
  { key: "dead-stock", label: "Dead stock (no sale in 90 days)", ranged: false, group: "Stock" },
  { key: "stock-movements", label: "Stock movement history", ranged: true, group: "Stock" },
  { key: "reconciliation", label: "Ledger reconciliation", ranged: false, group: "Control" },
  { key: "exceptions", label: "Exceptions (overrides, voids, variances)", ranged: true, group: "Control" },
];

const MONEY = /(total|amount|gross|discounts|tax|refunds|spend|sales|margin|value|avg_bill|net)$/;
const QTY = /(qty|units|qty_change|ledger_qty|difference|on_hand|reorder_level|reorder_qty)/;

export default function Reports() {
  const [name, setName] = useState("daily-sales");
  const weekAgo = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
  const [frm, setFrm] = useState(weekAgo);
  const [to, setTo] = useState(today());
  const report = REPORTS.find((r) => r.key === name)!;
  const data = useLoad(() => api.get(`/reports/${name}${qs({ frm, to })}`), [name, frm, to]);
  const dl = useAction();

  const rows = data.data?.rows ?? null;
  const cols: Col<any>[] = rows && rows.length
    ? Object.keys(rows[0]).map((k) => ({
        key: k,
        label: k.replace(/_/g, " "),
        num: MONEY.test(k) || QTY.test(k) || ["bills", "skus", "hour", "loyalty_points"].includes(k),
        render: MONEY.test(k) ? (r: any) => money(r[k]) : QTY.test(k) ? (r: any) => qty(r[k]) :
          k === "new_value" ? (r: any) => <Typography component="code" variant="caption" sx={{ fontFamily: "monospace" }}>{JSON.stringify(r[k])}</Typography> :
          k === "movement_type" || k === "action" || k === "method" ? (r: any) => <Chip size="small" variant="outlined" label={String(r[k]).replace(/_/g, " ").toLowerCase()} /> : undefined,
      }))
    : [];

  const groups = Array.from(new Set(REPORTS.map((r) => r.group)));

  return (
    <Box>
      <PageHeader title="Reports" subtitle="Every report can be downloaded as CSV." />
      <Card sx={{ p: 2, mb: 3 }}>
        <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} alignItems={{ md: "center" }}>
          <TextField select label="Report" value={name} onChange={(e) => setName(e.target.value)} sx={{ minWidth: 300 }}>
            {groups.flatMap((g) => [
              <ListSubheader key={`h-${g}`}>{g}</ListSubheader>,
              ...REPORTS.filter((r) => r.group === g).map((r) => <MenuItem key={r.key} value={r.key}>{r.label}</MenuItem>),
            ])}
          </TextField>
          {report.ranged && (
            <>
              <TextField label="From" type="date" value={frm} onChange={(e) => setFrm(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
            </>
          )}
          <Box sx={{ flex: 1 }} />
          <Button variant="outlined" startIcon={<DownloadRoundedIcon />} onClick={() => dl.run(() => api.download(`/reports/${name}${qs({ frm, to, format: "csv" })}`, `${name}_${frm}_${to}.csv`))}>Download CSV</Button>
        </Stack>
      </Card>
      {name === "reconciliation" && rows && rows.length === 0 && <Alert kind="ok">Stock on hand matches the stock ledger for every product.</Alert>}
      <Alert>{data.error || dl.error}</Alert>
      <Table rows={rows} cols={cols} empty={name === "reconciliation" ? "No differences" : "No data for this period"} maxHeight={640} />
    </Box>
  );
}
