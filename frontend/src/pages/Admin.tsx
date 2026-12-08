import AddRoundedIcon from "@mui/icons-material/AddRounded";
import { alpha, Avatar, Box, Button, Chip, FormControlLabel, Grid2 as Grid, MenuItem, Stack, Switch, TextField, Typography, useTheme } from "@mui/material";
import { useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Alert, Modal, PageHeader, Section, Table, Tabs, useAction, useLoad, when } from "../ui";

export default function Admin() {
  const [tab, setTab] = useState("users");
  return (
    <Box>
      <PageHeader title="Admin" subtitle="Staff accounts, outlets, suppliers and the audit trail." />
      <Tabs tabs={[["users", "Users"], ["outlets", "Outlets"], ["suppliers", "Suppliers"], ["audit", "Audit log"]]} value={tab} onChange={setTab} />
      {tab === "users" && <Users />}
      {tab === "outlets" && <Outlets />}
      {tab === "suppliers" && <Suppliers />}
      {tab === "audit" && <Audit />}
    </Box>
  );
}

const ROLES = ["CASHIER", "MANAGER", "CLERK", "ADMIN"];
const ROLE_COLOR: Record<string, "default" | "primary" | "secondary" | "warning"> = { ADMIN: "primary", MANAGER: "secondary", CLERK: "warning", CASHIER: "default" };
const title = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

function Users() {
  const { outlets } = useAuth();
  const theme = useTheme();
  const list = useLoad(() => api.get("/users"), []);
  const [edit, setEdit] = useState<any>(null);
  const code = Object.fromEntries(outlets.map((o) => [o.outlet_id, o.code]));
  return (
    <>
      <Stack direction="row" justifyContent="flex-end" sx={{ mb: 2 }}>
        <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setEdit({ name: "", username: "", password: "", role: "CASHIER", outlet_id: outlets[0]?.outlet_id ?? "", discount_limit_pct: "5", pin: "" })}>Add user</Button>
      </Stack>
      <Table
        rows={list.data}
        rowKey={(r) => r.user_id}
        onRow={(r) => setEdit({ ...r, password: "", pin: "", discount_limit_pct: String(Number(r.discount_limit_pct)) })}
        cols={[
          {
            key: "name", label: "User", render: (r) => (
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Avatar sx={{ width: 32, height: 32, fontSize: 13, bgcolor: alpha(theme.palette.primary.main, 0.12), color: "primary.main" }}>{r.name.split(" ").map((p: string) => p[0]).slice(0, 2).join("")}</Avatar>
                <Box><Typography variant="body2" fontWeight={600}>{r.name}</Typography><Typography variant="caption" color="text.secondary">@{r.username}</Typography></Box>
              </Stack>
            ),
          },
          { key: "role", label: "Role", render: (r) => <Chip size="small" color={ROLE_COLOR[r.role]} variant="outlined" label={title(r.role)} /> },
          { key: "outlet_id", label: "Outlet", render: (r) => code[r.outlet_id] || "All" },
          { key: "discount_limit_pct", label: "Discount limit", num: true, render: (r) => `${Number(r.discount_limit_pct)}%` },
          { key: "has_pin", label: "Override PIN", render: (r) => (r.has_pin ? <Chip size="small" label="Set" color="success" variant="outlined" /> : "—") },
          { key: "is_active", label: "Status", render: (r) => <Chip size="small" label={r.is_active ? "Active" : "Disabled"} color={r.is_active ? "success" : "default"} /> },
        ]}
      />
      {edit && <UserForm initial={edit} onClose={() => { setEdit(null); list.reload(); }} />}
    </>
  );
}

function UserForm({ initial, onClose }: { initial: any; onClose: () => void }) {
  const { outlets } = useAuth();
  const [f, setF] = useState(initial);
  const act = useAction();
  const isNew = !initial.user_id;
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const save = () =>
    act.run(async () => {
      const body: any = { name: f.name, role: f.role, outlet_id: f.role === "ADMIN" ? null : Number(f.outlet_id), discount_limit_pct: f.discount_limit_pct };
      if (f.password) body.password = f.password;
      if (f.pin) body.pin = f.pin;
      if (isNew) await api.post("/users", { ...body, username: f.username });
      else await api.patch(`/users/${f.user_id}`, { ...body, is_active: f.is_active });
      onClose();
    });
  return (
    <Modal title={isNew ? "Add user" : `Edit ${initial.username}`} onClose={onClose}
      actions={<><Button color="inherit" onClick={onClose}>Cancel</Button><Button variant="contained" disabled={act.busy} onClick={save}>Save</Button></>}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        <Grid size={{ xs: 12, sm: 6 }}><TextField fullWidth label="Name" value={f.name} onChange={set("name")} /></Grid>
        <Grid size={{ xs: 12, sm: 6 }}><TextField fullWidth label="Username" value={f.username} onChange={set("username")} disabled={!isNew} /></Grid>
        <Grid size={12}><TextField fullWidth type="password" label={isNew ? "Password" : "New password (leave blank to keep)"} helperText="At least 8 characters" value={f.password} onChange={set("password")} autoComplete="new-password" /></Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <TextField select fullWidth label="Role" value={f.role} onChange={set("role")}>{ROLES.map((r) => <MenuItem key={r} value={r}>{title(r)}</MenuItem>)}</TextField>
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          {f.role !== "ADMIN" ? (
            <TextField select fullWidth label="Outlet" value={f.outlet_id ?? ""} onChange={set("outlet_id")}>{outlets.map((o) => <MenuItem key={o.outlet_id} value={o.outlet_id}>{o.code} · {o.name}</MenuItem>)}</TextField>
          ) : <TextField fullWidth label="Outlet" value="All outlets" disabled />}
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}><TextField fullWidth type="number" label="Discount limit %" value={f.discount_limit_pct} onChange={set("discount_limit_pct")} /></Grid>
        {(f.role === "MANAGER" || f.role === "ADMIN") && (
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField fullWidth type="password" label={initial.has_pin ? "New override PIN" : "Override PIN"} helperText="6 digits; approves discounts, returns, variances" value={f.pin} onChange={set("pin")} slotProps={{ htmlInput: { inputMode: "numeric", maxLength: 6 } }} />
          </Grid>
        )}
        {!isNew && <Grid size={12}><FormControlLabel control={<Switch checked={f.is_active} onChange={set("is_active")} />} label="Active" /></Grid>}
      </Grid>
      <Alert>{act.error}</Alert>
    </Modal>
  );
}

function Outlets() {
  const list = useLoad(() => api.get("/outlets"), []);
  const [f, setF] = useState({ code: "", name: "", address: "", timezone: "Asia/Kolkata", tax_reg_no: "" });
  const act = useAction();
  return (
    <>
      <Section title="Add outlet">
        <Grid container spacing={2}>
          <Grid size={{ xs: 12, sm: 2 }}><TextField fullWidth label="Code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 6 }}><TextField fullWidth label="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Time zone" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Tax registration no." value={f.tax_reg_no} onChange={(e) => setF({ ...f, tax_reg_no: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <Button fullWidth variant="contained" startIcon={<AddRoundedIcon />} sx={{ height: 40 }} disabled={!f.code || !f.name || act.busy} onClick={() => act.run(async () => {
              await api.post("/outlets", { ...f, address: f.address || null, tax_reg_no: f.tax_reg_no || null });
              setF({ ...f, code: "", name: "", address: "", tax_reg_no: "" });
              list.reload();
            })}>Add outlet</Button>
          </Grid>
        </Grid>
        <Alert>{act.error}</Alert>
      </Section>
      <Table rows={list.data} cols={[
        { key: "code", label: "Code", render: (r) => <Chip size="small" label={r.code} /> },
        { key: "name", label: "Name", render: (r) => <Typography variant="body2" fontWeight={600}>{r.name}</Typography> },
        { key: "address", label: "Address" }, { key: "timezone", label: "Time zone" }, { key: "tax_reg_no", label: "Tax reg." },
        { key: "is_active", label: "Status", render: (r) => <Chip size="small" label={r.is_active ? "Active" : "Closed"} color={r.is_active ? "success" : "default"} /> },
      ]} />
    </>
  );
}

function Suppliers() {
  const list = useLoad(() => api.get("/suppliers"), []);
  const [f, setF] = useState({ name: "", phone: "", email: "", payment_terms_days: "30" });
  const act = useAction();
  return (
    <>
      <Section title="Add supplier">
        <Grid container spacing={2}>
          <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 3 }}><TextField fullWidth label="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 3 }}><TextField fullWidth label="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Grid>
          <Grid size={{ xs: 12, sm: 2 }}><TextField fullWidth type="number" label="Terms (days)" value={f.payment_terms_days} onChange={(e) => setF({ ...f, payment_terms_days: e.target.value })} /></Grid>
        </Grid>
        <Alert>{act.error}</Alert>
        <Button variant="contained" startIcon={<AddRoundedIcon />} sx={{ mt: 1 }} disabled={!f.name || act.busy} onClick={() => act.run(async () => {
          await api.post("/suppliers", { ...f, phone: f.phone || null, email: f.email || null, payment_terms_days: Number(f.payment_terms_days) });
          setF({ name: "", phone: "", email: "", payment_terms_days: "30" });
          list.reload();
        })}>Add supplier</Button>
      </Section>
      <Table rows={list.data} cols={[
        { key: "name", label: "Name", render: (r) => <Typography variant="body2" fontWeight={600}>{r.name}</Typography> },
        { key: "phone", label: "Phone" }, { key: "email", label: "Email" },
        { key: "payment_terms_days", label: "Terms", num: true, render: (r) => `${r.payment_terms_days} days` },
        { key: "is_active", label: "Status", render: (r) => <Chip size="small" label={r.is_active ? "Active" : "Inactive"} color={r.is_active ? "success" : "default"} /> },
      ]} />
    </>
  );
}

function Audit() {
  const list = useLoad(() => api.get("/audit"), []);
  return (
    <Table
      maxHeight={640}
      dense
      rows={list.data}
      rowKey={(r) => r.audit_id}
      cols={[
        { key: "created_at", label: "When", render: (r) => when(r.created_at) },
        { key: "username", label: "User" },
        { key: "action", label: "Action", render: (r) => <Chip size="small" variant="outlined" label={r.action.replace(/_/g, " ").toLowerCase()} /> },
        { key: "entity", label: "Entity", render: (r) => `${r.entity.replace(/_/g, " ")}${r.entity_id ? ` #${r.entity_id}` : ""}` },
        { key: "new_value", label: "Details", render: (r) => <Typography component="code" variant="caption" sx={{ fontFamily: "monospace", color: "text.secondary" }}>{r.new_value ? JSON.stringify(r.new_value).slice(0, 120) : ""}</Typography> },
      ]}
    />
  );
}
