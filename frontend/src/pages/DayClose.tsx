import EventAvailableRoundedIcon from "@mui/icons-material/EventAvailableRounded";
import { Box, Button, Chip, Grid2 as Grid, Typography } from "@mui/material";
import { api } from "../api";
import { Alert, money, PageHeader, Section, StatCard, Table, useAction, useLoad, when } from "../ui";

export default function DayClose() {
  const preview = useLoad(() => api.get("/day-close/preview"), []);
  const history = useLoad(() => api.get("/day-close"), []);
  const shifts = useLoad(() => api.get("/shifts"), []);
  const act = useAction();
  const t = preview.data?.totals;
  const blockers: string[] = preview.data?.blockers ?? [];

  const close = () => {
    if (!window.confirm(`Close business day ${t.business_date}? Sales for that day are locked afterwards; later corrections go to the next day.`)) return;
    act.run(async () => {
      await api.post("/day-close", { business_date: t.business_date });
      preview.reload();
      history.reload();
    });
  };

  return (
    <Box>
      <PageHeader
        title="End-of-day close"
        subtitle={t ? `Business day ${new Date(t.business_date + "T00:00:00").toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}` : " "}
        actions={t && blockers.length === 0 ? <Button variant="contained" color="success" startIcon={<EventAvailableRoundedIcon />} disabled={act.busy} onClick={close}>Close day</Button> : undefined}
      />
      <Alert>{preview.error || act.error}</Alert>
      {blockers.length > 0 && <Alert kind="warning">Before closing: {blockers.join("; ")}.</Alert>}
      {t && (
        <>
          <Grid container spacing={2.5} sx={{ mb: 3 }}>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Bills" value={t.bills} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Sales total" value={money(t.total)} hint={`Gross ${money(t.gross)} · tax ${money(t.tax)}`} color="success" /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Discounts & refunds" value={money(Number(t.discounts) + Number(t.refunds))} hint={`${money(t.discounts)} discounts · ${money(t.refunds)} refunds`} color="warning" /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Net" value={money(t.net)} color="secondary" /></Grid>
          </Grid>
          <Grid container spacing={2.5}>
            <Grid size={{ xs: 12, md: 6 }}>
              <Section title="By payment method" noPad sx={{ height: "100%", mb: 0 }}>
                <Table outlined={false} dense rows={t.by_method} empty="No payments" cols={[
                  { key: "method", label: "Method", render: (r) => <Chip size="small" variant="outlined" label={r.method} /> },
                  { key: "bills", label: "Bills", num: true },
                  { key: "amount", label: "Amount", num: true, render: (r) => money(r.amount) },
                ]} />
              </Section>
            </Grid>
            <Grid size={{ xs: 12, md: 6 }}>
              <Section title="By category" noPad sx={{ height: "100%", mb: 0 }}>
                <Table outlined={false} dense rows={t.by_category} empty="No sales" cols={[
                  { key: "category", label: "Category" },
                  { key: "units", label: "Units", num: true, render: (r) => Number(r.units) },
                  { key: "amount", label: "Amount", num: true, render: (r) => money(r.amount) },
                ]} />
              </Section>
            </Grid>
          </Grid>
        </>
      )}
      <Typography variant="subtitle1" sx={{ mt: 4, mb: 1.5 }}>Shifts</Typography>
      <Table
        maxHeight={360}
        rows={shifts.data}
        cols={[
          { key: "shift_id", label: "#" },
          { key: "cashier", label: "Cashier" },
          { key: "opened_at", label: "Opened", render: (r) => when(r.opened_at) },
          { key: "closed_at", label: "Closed", render: (r) => (r.closed_at ? when(r.closed_at) : <Chip size="small" color="info" label="Open" />) },
          { key: "expected_cash", label: "Expected", num: true, render: (r) => (r.expected_cash == null ? "—" : money(r.expected_cash)) },
          { key: "counted_cash", label: "Counted", num: true, render: (r) => (r.counted_cash == null ? "—" : money(r.counted_cash)) },
          { key: "variance", label: "Variance", num: true, render: (r) => (r.variance == null ? "—" : <Chip size="small" variant="outlined" color={Number(r.variance) === 0 ? "success" : "warning"} label={money(r.variance)} />) },
        ]}
      />
      <Typography variant="subtitle1" sx={{ mb: 1.5 }}>Closed days</Typography>
      <Table
        maxHeight={420}
        rows={history.data}
        empty="No days closed yet"
        cols={[
          { key: "business_date", label: "Date", render: (r) => <Typography variant="body2" fontWeight={600}>{r.business_date}</Typography> },
          { key: "bills", label: "Bills", num: true, render: (r) => r.totals.bills },
          { key: "total", label: "Sales", num: true, render: (r) => money(r.totals.total) },
          { key: "net", label: "Net", num: true, render: (r) => money(r.totals.net) },
          { key: "closed_by_name", label: "Closed by" },
          { key: "closed_at", label: "At", render: (r) => when(r.closed_at) },
        ]}
      />
    </Box>
  );
}
