import DeleteForeverRoundedIcon from "@mui/icons-material/DeleteForeverRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
import PersonAddAltRoundedIcon from "@mui/icons-material/PersonAddAltRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import StarsRoundedIcon from "@mui/icons-material/StarsRounded";
import {
  alpha, Avatar, Box, Button, Chip, Grid2 as Grid, InputAdornment, Stack, TextField, Typography, useTheme,
} from "@mui/material";
import { useState } from "react";
import { api, qs } from "../api";
import { can, useAuth } from "../auth";
import { Alert, Modal, money, PageHeader, StatCard, Table, useAction, useLoad, when } from "../ui";

function initials(name?: string | null) {
  return (name || "?").split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
}

export default function Customers() {
  const { user } = useAuth();
  const theme = useTheme();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useLoad(() => api.get(`/customers${qs({ q: term, limit: 200 })}`), [term]);

  return (
    <Box>
      <PageHeader
        title="Customers"
        subtitle="Profiles, purchase history and loyalty."
        actions={<Button variant="contained" startIcon={<PersonAddAltRoundedIcon />} onClick={() => setAdding(true)}>Add customer</Button>}
      />
      <TextField
        placeholder="Search by name or phone"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && setTerm(q)}
        sx={{ mb: 2.5, maxWidth: 420 }}
        fullWidth
        slotProps={{ htmlInput: { "aria-label": "Search customers" }, input: { startAdornment: <InputAdornment position="start"><SearchRoundedIcon fontSize="small" /></InputAdornment> } }}
      />
      <Alert>{list.error}</Alert>
      <Table
        rows={list.data}
        onRow={(r) => setOpen(r.customer_id)}
        rowKey={(r) => r.customer_id}
        cols={[
          {
            key: "name", label: "Customer", render: (r) => (
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Avatar sx={{ width: 34, height: 34, fontSize: 13, bgcolor: alpha(theme.palette.primary.main, 0.12), color: "primary.main" }}>{initials(r.name)}</Avatar>
                <Box><Typography variant="body2" fontWeight={600}>{r.name || "Unnamed"}</Typography><Typography variant="caption" color="text.secondary">{r.phone}</Typography></Box>
              </Stack>
            ),
          },
          { key: "visits", label: "Bills", num: true },
          { key: "lifetime_spend", label: "Lifetime spend", num: true, render: (r) => money(r.lifetime_spend) },
          { key: "loyalty_points", label: "Points", num: true, render: (r) => <Chip size="small" icon={<StarsRoundedIcon />} label={r.loyalty_points} variant="outlined" color={r.loyalty_points ? "warning" : "default"} /> },
          { key: "store_credit", label: "Store credit", num: true, render: (r) => money(r.store_credit) },
        ]}
      />
      {open && <Profile id={open} manager={can.manage(user)} onClose={() => { setOpen(null); list.reload(); }} />}
      {adding && <AddCustomer onClose={() => { setAdding(false); list.reload(); }} />}
    </Box>
  );
}

function AddCustomer({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ phone: "", name: "", email: "" });
  const act = useAction();
  return (
    <Modal
      title="Add customer"
      onClose={onClose}
      actions={<><Button color="inherit" onClick={onClose}>Cancel</Button><Button variant="contained" disabled={!form.phone || act.busy}
        onClick={() => act.run(async () => { await api.post("/customers", { ...form, email: form.email || null, name: form.name || null }); onClose(); })}>Save</Button></>}
    >
      <Stack spacing={2} sx={{ pt: 1 }}>
        <TextField label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} autoFocus required />
        <TextField label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <TextField label="Email (optional)" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <Alert>{act.error}</Alert>
      </Stack>
    </Modal>
  );
}

function Profile({ id, manager, onClose }: { id: number; manager: boolean; onClose: () => void }) {
  const theme = useTheme();
  const c = useLoad(() => api.get(`/customers/${id}`), [id]);
  const sales = useLoad(() => api.get(`/customers/${id}/sales`), [id]);
  const [edit, setEdit] = useState<any>(null);
  const act = useAction();

  if (!c.data) return null;
  const cust = c.data;
  return (
    <Modal title="Customer profile" onClose={onClose} wide>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2} alignItems={{ sm: "center" }} sx={{ mb: 3 }}>
        <Avatar sx={{ width: 64, height: 64, fontSize: 22, bgcolor: alpha(theme.palette.primary.main, 0.14), color: "primary.main" }}>{initials(cust.name)}</Avatar>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h6">{cust.name || "Unnamed customer"}</Typography>
          <Typography variant="body2" color="text.secondary">{cust.phone}{cust.email ? ` · ${cust.email}` : ""} · since {when(cust.created_at)}</Typography>
        </Box>
        {manager && !edit && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button size="small" variant="outlined" startIcon={<EditRoundedIcon />} onClick={() => setEdit({ phone: cust.phone, name: cust.name, email: cust.email })}>Edit</Button>
            <Button size="small" variant="outlined" startIcon={<DownloadRoundedIcon />} onClick={() => act.run(() => api.download(`/customers/${id}/export`, `customer-${id}.json`))}>Export</Button>
            <Button size="small" color="error" startIcon={<DeleteForeverRoundedIcon />} disabled={act.busy} onClick={() => {
              if (window.confirm("Erase this customer's personal data? Their name, phone and email are removed for good; sales records stay. This cannot be undone."))
                act.run(async () => { await api.post(`/customers/${id}/erase`); onClose(); });
            }}>Erase</Button>
          </Stack>
        )}
      </Stack>
      {edit && (
        <Grid container spacing={2} sx={{ mb: 3 }}>
          <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Phone" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Name" value={edit.name || ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Email" value={edit.email || ""} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Grid>
          <Grid size={12}>
            <Stack direction="row" spacing={1}>
              <Button variant="contained" disabled={act.busy} onClick={() => act.run(async () => {
                await api.patch(`/customers/${id}`, { phone: edit.phone, name: edit.name || null, email: edit.email || null });
                setEdit(null);
                c.reload();
              })}>Save changes</Button>
              <Button color="inherit" onClick={() => setEdit(null)}>Cancel</Button>
            </Stack>
          </Grid>
        </Grid>
      )}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid size={{ xs: 6, md: 3 }}><StatCard label="Lifetime spend" value={money(cust.lifetime_spend, 0)} /></Grid>
        <Grid size={{ xs: 6, md: 3 }}><StatCard label="Bills" value={cust.visits} /></Grid>
        <Grid size={{ xs: 6, md: 3 }}><StatCard label="Loyalty points" value={cust.loyalty_points} color="warning" /></Grid>
        <Grid size={{ xs: 6, md: 3 }}><StatCard label="Store credit" value={money(cust.store_credit)} color="success" /></Grid>
      </Grid>
      <Alert>{act.error}</Alert>
      <Typography variant="subtitle1" sx={{ mb: 1.5 }}>Purchase history</Typography>
      <Table
        dense
        maxHeight={360}
        rows={sales.data}
        empty="No purchases yet"
        cols={[
          { key: "business_date", label: "Date" },
          { key: "outlet", label: "Outlet" },
          { key: "bill_no", label: "Bill" },
          { key: "grand_total", label: "Total", num: true, render: (r) => money(r.grand_total) },
        ]}
      />
    </Modal>
  );
}
