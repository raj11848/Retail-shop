import AddRoundedIcon from "@mui/icons-material/AddRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import UploadFileRoundedIcon from "@mui/icons-material/UploadFileRounded";
import {
  Box, Button, Chip, FormControlLabel, Grid2 as Grid, InputAdornment, MenuItem, Stack, Switch, TextField, Typography,
} from "@mui/material";
import { useState } from "react";
import { api, qs } from "../api";
import { can, useAuth } from "../auth";
import { Alert, Modal, money, PageHeader, qty, Section, Table, Tabs, useAction, useLoad } from "../ui";

const EMPTY = { sku: "", barcode: "", name: "", category_id: "", brand: "", unit: "pcs", cost_price: "0", selling_price: "", tax_rate: "0", is_batch_tracked: false, is_active: true };

export default function Catalog() {
  const { user } = useAuth();
  const admin = can.admin(user);
  const [tab, setTab] = useState("products");
  const [adding, setAdding] = useState(false);
  return (
    <Box>
      <PageHeader
        title="Catalog"
        subtitle="Products, prices, tax rates and categories."
        actions={admin && tab === "products" ? <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAdding(true)}>Add product</Button> : undefined}
      />
      {admin && <Tabs tabs={[["products", "Products"], ["categories", "Categories"], ["import", "Bulk import"]]} value={tab} onChange={setTab} />}
      {tab === "products" && <Products admin={admin} adding={adding} setAdding={setAdding} />}
      {tab === "categories" && <Categories />}
      {tab === "import" && <Import />}
    </Box>
  );
}

function Products({ admin, adding, setAdding }: { admin: boolean; adding: boolean; setAdding: (v: boolean) => void }) {
  const cats = useLoad(() => api.get("/categories"), []);
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [cat, setCat] = useState("");
  const [inactive, setInactive] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const list = useLoad(() => api.get(`/products${qs({ q: term, category_id: cat, include_inactive: inactive || undefined, limit: 500 })}`), [term, cat, inactive]);

  return (
    <>
      <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} alignItems={{ md: "center" }} sx={{ mb: 2.5 }}>
        <TextField placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setTerm(q)} sx={{ maxWidth: 380 }} fullWidth
          slotProps={{ htmlInput: { "aria-label": "Search products" }, input: { startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> } }} />
        <TextField select label="Category" value={cat} onChange={(e) => setCat(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">All categories</MenuItem>
          {(cats.data || []).map((c: any) => <MenuItem key={c.category_id} value={c.category_id}>{c.name}</MenuItem>)}
        </TextField>
        {admin && <FormControlLabel control={<Switch checked={inactive} onChange={(e) => setInactive(e.target.checked)} />} label="Show inactive" />}
      </Stack>
      <Alert>{list.error}</Alert>
      <Table
        rows={list.data}
        rowKey={(r) => r.product_id}
        onRow={admin ? (r) => setEdit({ ...r, category_id: r.category_id ?? "", barcode: r.barcode ?? "", brand: r.brand ?? "", cost_price: String(Number(r.cost_price)), selling_price: String(Number(r.selling_price)), tax_rate: String(Number(r.tax_rate)) }) : undefined}
        cols={[
          {
            key: "name", label: "Product", render: (r) => (
              <Box>
                <Stack direction="row" spacing={0.75} alignItems="center">
                  <Typography variant="body2" fontWeight={600}>{r.name}</Typography>
                  {!r.is_active && <Chip size="small" label="Inactive" sx={{ height: 18, fontSize: 11 }} />}
                  {r.is_batch_tracked && <Chip size="small" color="info" variant="outlined" label="Batches" sx={{ height: 18, fontSize: 11 }} />}
                </Stack>
                <Typography variant="caption" color="text.secondary">{r.sku}{r.barcode ? ` · ${r.barcode}` : ""}</Typography>
              </Box>
            ),
          },
          { key: "category", label: "Category", render: (r) => <Chip size="small" variant="outlined" label={r.category || "—"} /> },
          { key: "brand", label: "Brand" },
          { key: "cost_price", label: "Cost", num: true, render: (r) => money(r.cost_price) },
          { key: "selling_price", label: "Price", num: true, render: (r) => <Typography variant="body2" fontWeight={600}>{money(r.selling_price)}</Typography> },
          { key: "margin", label: "Margin", num: true, render: (r) => Number(r.selling_price) ? `${(((Number(r.selling_price) - Number(r.cost_price)) / Number(r.selling_price)) * 100).toFixed(0)}%` : "—" },
          { key: "tax_rate", label: "Tax", num: true, render: (r) => `${Number(r.tax_rate)}%` },
          { key: "qty_on_hand", label: "On hand", num: true, render: (r) => (r.qty_on_hand == null ? "—" : qty(r.qty_on_hand)) },
        ]}
      />
      {(edit || adding) && <ProductForm initial={edit || { ...EMPTY }} cats={cats.data || []} onClose={() => { setEdit(null); setAdding(false); list.reload(); }} />}
    </>
  );
}

function ProductForm({ initial, cats, onClose }: { initial: any; cats: any[]; onClose: () => void }) {
  const [f, setF] = useState(initial);
  const act = useAction();
  const isNew = !initial.product_id;
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  const save = () =>
    act.run(async () => {
      const body: any = {
        barcode: f.barcode || null, name: f.name, category_id: f.category_id ? Number(f.category_id) : null, brand: f.brand || null,
        unit: f.unit, cost_price: f.cost_price, selling_price: f.selling_price, tax_rate: f.tax_rate, is_batch_tracked: f.is_batch_tracked,
      };
      if (isNew) await api.post("/products", { ...body, sku: f.sku });
      else await api.patch(`/products/${f.product_id}`, { ...body, is_active: f.is_active });
      onClose();
    });

  const rupee = { input: { startAdornment: <InputAdornment position="start">₹</InputAdornment> }, htmlInput: { min: 0, step: "0.01" } };
  return (
    <Modal
      title={isNew ? "Add product" : `Edit ${initial.name}`}
      onClose={onClose}
      wide
      actions={<><Button color="inherit" onClick={onClose}>Cancel</Button><Button variant="contained" disabled={act.busy || !f.sku || !f.name || f.selling_price === ""} onClick={save}>Save product</Button></>}
    >
      <Grid container spacing={2} sx={{ pt: 1 }}>
        <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="SKU" value={f.sku} onChange={set("sku")} disabled={!isNew} required /></Grid>
        <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Barcode" value={f.barcode} onChange={set("barcode")} /></Grid>
        <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Unit" value={f.unit} onChange={set("unit")} /></Grid>
        <Grid size={{ xs: 12, sm: 8 }}><TextField fullWidth label="Name" value={f.name} onChange={set("name")} required /></Grid>
        <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Brand" value={f.brand} onChange={set("brand")} /></Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <TextField select fullWidth label="Category" value={f.category_id} onChange={set("category_id")}>
            <MenuItem value="">None</MenuItem>
            {cats.map((c) => <MenuItem key={c.category_id} value={c.category_id}>{c.name}</MenuItem>)}
          </TextField>
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Selling price (before tax)" type="number" value={f.selling_price} onChange={set("selling_price")} slotProps={rupee} required /></Grid>
        <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Tax rate" type="number" value={f.tax_rate} onChange={set("tax_rate")} slotProps={{ input: { endAdornment: <InputAdornment position="end">%</InputAdornment> } }} /></Grid>
        <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Cost price" type="number" value={f.cost_price} onChange={set("cost_price")} slotProps={rupee} helperText={isNew ? undefined : "Receiving updates this to the weighted average"} /></Grid>
        <Grid size={12}>
          <Stack direction="row" spacing={3}>
            <FormControlLabel control={<Switch checked={f.is_batch_tracked} onChange={set("is_batch_tracked")} />} label="Track batches and expiry" />
            {!isNew && <FormControlLabel control={<Switch checked={f.is_active} onChange={set("is_active")} />} label="Active (for sale)" />}
          </Stack>
        </Grid>
      </Grid>
      <Alert>{act.error}</Alert>
    </Modal>
  );
}

function Categories() {
  const cats = useLoad(() => api.get("/categories"), []);
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const act = useAction();
  const byId = Object.fromEntries((cats.data || []).map((c: any) => [c.category_id, c.name]));
  return (
    <>
      <Section title="Add category">
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} sx={{ minWidth: 240 }} />
          <TextField select label="Parent" value={parent} onChange={(e) => setParent(e.target.value)} sx={{ minWidth: 200 }}>
            <MenuItem value="">Top level</MenuItem>
            {(cats.data || []).map((c: any) => <MenuItem key={c.category_id} value={c.category_id}>{c.name}</MenuItem>)}
          </TextField>
          <Button variant="contained" startIcon={<AddRoundedIcon />} disabled={!name || act.busy} onClick={() => act.run(async () => {
            await api.post("/categories", { name, parent_id: parent ? Number(parent) : null });
            setName("");
            cats.reload();
          })}>Add</Button>
        </Stack>
        <Alert>{act.error}</Alert>
      </Section>
      <Table rows={cats.data} cols={[{ key: "name", label: "Category", render: (r) => <Typography variant="body2" fontWeight={600}>{r.name}</Typography> }, { key: "parent_id", label: "Parent", render: (r) => byId[r.parent_id] || "—" }]} />
    </>
  );
}

function Import() {
  const [csv, setCsv] = useState("sku,barcode,name,category,brand,unit,cost_price,selling_price,tax_rate\n");
  const [result, setResult] = useState<any>(null);
  const act = useAction();
  return (
    <Section title="Bulk import from CSV" subtitle="Existing SKUs are updated and new ones created. Every row is checked first; if any row fails, nothing is saved.">
      <TextField multiline minRows={10} fullWidth value={csv} onChange={(e) => setCsv(e.target.value)}
        slotProps={{ htmlInput: { "aria-label": "CSV data", spellCheck: false, style: { fontFamily: "ui-monospace, Menlo, monospace", fontSize: 13 } } }} />
      <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
        <Button variant="outlined" component="label" startIcon={<UploadFileRoundedIcon />}>
          Load file
          <input type="file" accept=".csv,text/csv" hidden onChange={async (e) => { const file = e.target.files?.[0]; if (file) setCsv(await file.text()); }} />
        </Button>
        <Button variant="contained" disabled={act.busy} onClick={() => act.run(async () => setResult(await api.post("/products/import", { csv })))}>Import</Button>
      </Stack>
      <Alert>{act.error}</Alert>
      {result && <Alert kind="ok">Imported: {result.created} created, {result.updated} updated.</Alert>}
    </Section>
  );
}
