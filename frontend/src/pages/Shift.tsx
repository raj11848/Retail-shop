import LockClockRoundedIcon from "@mui/icons-material/LockClockRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import { Box, Button, Card, CardContent, Chip, Divider, Grid2 as Grid, InputAdornment, Stack, TextField, Typography } from "@mui/material";
import { useState } from "react";
import { api } from "../api";
import { Alert, CURRENCY, money, PageHeader, Section, StatCard, useAction, useLoad, when } from "../ui";

// Note and coin denominations for the drawer count.
const DENOMS = [500, 200, 100, 50, 20, 10, 5, 2, 1];

export default function Shift() {
  const shift = useLoad(() => api.get("/shifts/current"), []);
  const [float, setFloat] = useState("1000");
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [closed, setClosed] = useState<any>(null);
  const act = useAction();
  const counted = DENOMS.reduce((s, d) => s + d * (Number(counts[d]) || 0), 0);

  const open = () =>
    act.run(async () => {
      await api.post("/shifts", { opening_float: Number(float) || 0 });
      setClosed(null);
      shift.reload();
    });

  const close = () =>
    act.run(async () => {
      const r = await api.post(`/shifts/${shift.data.shift_id}/close`, { counted_cash: counted.toFixed(2) });
      setClosed(r);
      setCounts({});
      shift.reload();
    });

  const s = shift.data;
  const diff = s ? counted - Number(s.expected_cash) : 0;

  return (
    <Box sx={{ maxWidth: 980, mx: "auto" }}>
      <PageHeader title="Shift" subtitle={s ? `Open since ${when(s.opened_at)}` : "Open your till with a starting float."} />
      {closed && (
        <Alert kind={Number(closed.variance) === 0 ? "ok" : "warning"} onClose={() => setClosed(null)}>
          Shift closed: {closed.bills} bills, {money(closed.sales_total)} in sales. Expected {money(closed.expected_cash)}, counted {money(closed.counted_cash)}, variance {money(closed.variance)}.
        </Alert>
      )}
      {s ? (
        <>
          <Grid container spacing={2.5} sx={{ mb: 3 }}>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Opening float" value={money(s.opening_float)} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Cash sales" value={money(s.cash_sales)} color="success" /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Cash refunds" value={money(s.cash_refunds)} color="error" /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatCard label="Expected in drawer" value={money(s.expected_cash)} hint={`${s.bills} bills · ${money(s.sales_total)}`} /></Grid>
          </Grid>
          <Section title="Count the drawer" subtitle="Enter how many of each note and coin are in the till.">
            <Grid container spacing={1.5}>
              {DENOMS.map((d) => (
                <Grid key={d} size={{ xs: 6, sm: 4, md: 4 }}>
                  <TextField
                    fullWidth
                    type="number"
                    value={counts[d] || ""}
                    onChange={(e) => setCounts({ ...counts, [d]: e.target.value })}
                    slotProps={{
                      htmlInput: { min: 0, inputMode: "numeric", "aria-label": `${CURRENCY}${d} count` },
                      input: {
                        startAdornment: <InputAdornment position="start"><Chip size="small" label={`${CURRENCY}${d}`} sx={{ minWidth: 56 }} /></InputAdornment>,
                        endAdornment: <InputAdornment position="end"><Typography variant="caption" color="text.secondary">{money(d * (Number(counts[d]) || 0), 0)}</Typography></InputAdornment>,
                      },
                    }}
                  />
                </Grid>
              ))}
            </Grid>
            <Divider sx={{ my: 2.5 }} />
            <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "center" }} spacing={2}>
              <Stack direction="row" spacing={4}>
                <Box><Typography variant="caption" color="text.secondary">Counted</Typography><Typography variant="h5">{money(counted)}</Typography></Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Difference</Typography>
                  <Typography variant="h5" color={diff === 0 ? "success.main" : "warning.main"}>{money(diff)}</Typography>
                </Box>
              </Stack>
              <Button variant="contained" size="large" color="error" startIcon={<LockClockRoundedIcon />} disabled={act.busy} onClick={close}>Close shift</Button>
            </Stack>
            <Alert>{act.error}</Alert>
          </Section>
        </>
      ) : (
        !shift.loading && (
          <Card sx={{ maxWidth: 480 }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="subtitle1" gutterBottom>Open a shift</Typography>
              <TextField label="Opening float (cash in drawer)" type="number" value={float} onChange={(e) => setFloat(e.target.value)} fullWidth sx={{ my: 2 }}
                slotProps={{ input: { startAdornment: <InputAdornment position="start">{CURRENCY}</InputAdornment> }, htmlInput: { min: 0, step: "0.01" } }} />
              <Alert>{act.error}</Alert>
              <Button variant="contained" size="large" fullWidth startIcon={<PlayArrowRoundedIcon />} disabled={act.busy} onClick={open}>Open shift</Button>
            </CardContent>
          </Card>
        )
      )}
    </Box>
  );
}
