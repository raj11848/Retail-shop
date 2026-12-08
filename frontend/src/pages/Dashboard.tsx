import AccessTimeRoundedIcon from "@mui/icons-material/AccessTimeRounded";
import CalendarMonthRoundedIcon from "@mui/icons-material/CalendarMonthRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import Inventory2RoundedIcon from "@mui/icons-material/Inventory2Rounded";
import LocalShippingRoundedIcon from "@mui/icons-material/LocalShippingRounded";
import PauseCircleRoundedIcon from "@mui/icons-material/PauseCircleRounded";
import PeopleAltRoundedIcon from "@mui/icons-material/PeopleAltRounded";
import ReceiptLongRoundedIcon from "@mui/icons-material/ReceiptLongRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import ReportProblemRoundedIcon from "@mui/icons-material/ReportProblemRounded";
import ShoppingBagRoundedIcon from "@mui/icons-material/ShoppingBagRounded";
import TrendingUpRoundedIcon from "@mui/icons-material/TrendingUpRounded";
import WarehouseRoundedIcon from "@mui/icons-material/WarehouseRounded";
import {
  alpha, Avatar, Box, Button, Card, Chip, Grid2 as Grid, LinearProgress, List, ListItem, ListItemAvatar, ListItemButton,
  ListItemText, Skeleton, Stack, ToggleButton, ToggleButtonGroup, Typography, useTheme,
} from "@mui/material";
import { BarChart, LineChart, PieChart } from "@mui/x-charts";
import { ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, qs } from "../api";
import { useAuth } from "../auth";
import { seriesColors } from "../theme";
import { Alert, compactMoney, money, PageHeader, qty, Section, StatCard, Table, useLoad, when } from "../ui";

// Colour follows the entity, never its rank: each payment method keeps its slot.
const METHOD_SLOT: Record<string, number> = { CASH: 0, UPI: 1, CARD: 2, POINTS: 3, CREDIT: 4 };
const METHOD_LABEL: Record<string, string> = { CASH: "Cash", UPI: "UPI", CARD: "Card", POINTS: "Points", CREDIT: "Store credit" };

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function shortDay(d: string) {
  return new Date(d + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export default function Dashboard() {
  const { user } = useAuth();
  const theme = useTheme();
  const nav = useNavigate();
  const colors = seriesColors(theme.palette.mode);
  const isAdmin = user?.role === "ADMIN";
  const [scope, setScope] = useState<"outlet" | "all">(isAdmin ? "all" : "outlet");
  const [days, setDays] = useState(14);
  const d = useLoad<any>(() => api.get(`/dashboard${qs({ scope, days })}`), [scope, days]);
  const k = d.data?.kpis;

  const axisSx = {
    "& .MuiChartsAxis-line, & .MuiChartsAxis-tick": { stroke: theme.palette.divider },
    "& .MuiChartsAxis-tickLabel": { fill: theme.palette.text.secondary },
    "& .MuiChartsGrid-line": { stroke: theme.palette.divider, strokeDasharray: "3 3" },
  };

  return (
    <Box>
      <PageHeader
        title={`${greeting()}, ${user?.name.split(" ")[0]}`}
        subtitle={d.data ? `Business day ${new Date(d.data.business_date + "T00:00:00").toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })} · ${scope === "all" ? "all outlets" : "this outlet"}` : " "}
        actions={
          <>
            {isAdmin && (
              <ToggleButtonGroup size="small" exclusive value={scope} onChange={(_, v) => v && setScope(v)} aria-label="Scope">
                <ToggleButton value="outlet">This outlet</ToggleButton>
                <ToggleButton value="all">All outlets</ToggleButton>
              </ToggleButtonGroup>
            )}
            <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v) => v && setDays(v)} aria-label="Trend range">
              <ToggleButton value={7}>7D</ToggleButton>
              <ToggleButton value={14}>14D</ToggleButton>
              <ToggleButton value={30}>30D</ToggleButton>
            </ToggleButtonGroup>
            <Button variant="outlined" color="inherit" startIcon={<RefreshRoundedIcon />} onClick={d.reload} sx={{ borderColor: "divider" }}>Refresh</Button>
          </>
        }
      />
      {d.loading && <LinearProgress sx={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 2000 }} />}
      <Alert>{d.error}</Alert>

      {/* KPI row */}
      <Grid container spacing={2.5} sx={{ mb: 3 }}>
        {k ? (
          <>
            <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
              <StatCard label="Today's sales" value={money(k.sales)} delta={k.sales_change_pct} deltaLabel="vs same time yesterday" icon={<TrendingUpRoundedIcon fontSize="small" />} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
              <StatCard label="Bills today" value={k.bills} delta={k.bills_change_pct} deltaLabel="vs same time yesterday" icon={<ReceiptLongRoundedIcon fontSize="small" />} color="secondary" />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
              <StatCard label="Average bill" value={money(k.avg_bill)} delta={k.avg_bill_change_pct} deltaLabel="vs same time yesterday" icon={<ShoppingBagRoundedIcon fontSize="small" />} color="warning" />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
              <StatCard label="Month to date" value={compactMoney(k.month_sales)} hint={`Net today ${money(k.net)} after ${money(k.refunds)} refunds`} icon={<CalendarMonthRoundedIcon fontSize="small" />} color="success" />
            </Grid>
          </>
        ) : (
          [0, 1, 2, 3].map((i) => (
            <Grid key={i} size={{ xs: 12, sm: 6, lg: 3 }}><Skeleton variant="rounded" height={138} sx={{ borderRadius: 4 }} /></Grid>
          ))
        )}
      </Grid>

      {/* Trend + payment mix */}
      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, lg: 8 }}>
          <Section title="Sales trend" subtitle={`Daily sales, last ${days} days`} sx={{ height: "100%", mb: 0 }}>
            {d.data ? (
              <LineChart
                height={300}
                margin={{ top: 16, right: 16, bottom: 28, left: 64 }}
                grid={{ horizontal: true }}
                xAxis={[{ scaleType: "point", data: d.data.trend.map((t: any) => t.day), valueFormatter: (v: string) => shortDay(v), tickLabelInterval: (_: any, i: number) => days <= 14 || i % 3 === 0 }]}
                yAxis={[{ valueFormatter: (v: number) => compactMoney(v) }]}
                series={[{ data: d.data.trend.map((t: any) => Number(t.sales)), label: "Sales", color: colors[0], area: true, showMark: false, curve: "monotoneX", valueFormatter: (v: number | null) => money(v ?? 0) }]}
                slotProps={{ legend: { hidden: true } }}
                sx={{ ...axisSx, "& .MuiAreaElement-root": { fillOpacity: 0.14 }, "& .MuiLineElement-root": { strokeWidth: 2 } }}
              />
            ) : <Skeleton variant="rounded" height={300} />}
          </Section>
        </Grid>
        <Grid size={{ xs: 12, lg: 4 }}>
          <Section title="Payment mix" subtitle="Last 7 days, by amount" sx={{ height: "100%", mb: 0 }}>
            {d.data ? <PaymentMix rows={d.data.payments} colors={colors} /> : <Skeleton variant="rounded" height={300} />}
          </Section>
        </Grid>

        {/* Hourly + categories */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Section title="Today by hour" subtitle="Sales per hour of the business day" sx={{ height: "100%", mb: 0 }}>
            {d.data ? (
              <BarChart
                height={260}
                margin={{ top: 12, right: 8, bottom: 28, left: 56 }}
                grid={{ horizontal: true }}
                borderRadius={4}
                xAxis={[{ scaleType: "band", data: d.data.hourly.map((h: any) => h.hour), valueFormatter: (h: number) => `${h % 12 || 12}${h < 12 ? "a" : "p"}`, categoryGapRatio: 0.35 } as any]}
                yAxis={[{ valueFormatter: (v: number) => compactMoney(v) }]}
                series={[{ data: d.data.hourly.map((h: any) => Number(h.sales)), label: "Sales", color: colors[0], valueFormatter: (v: number | null) => money(v ?? 0) }]}
                slotProps={{ legend: { hidden: true } }}
                sx={axisSx}
              />
            ) : <Skeleton variant="rounded" height={260} />}
          </Section>
        </Grid>
        <Grid size={{ xs: 12, md: 6 }}>
          <Section title="Sales by category" subtitle="Last 7 days, before tax" sx={{ height: "100%", mb: 0 }}>
            {d.data ? (
              <BarChart
                height={260}
                layout="horizontal"
                margin={{ top: 8, right: 16, bottom: 28, left: 104 }}
                grid={{ vertical: true }}
                borderRadius={4}
                yAxis={[{ scaleType: "band", data: d.data.categories.map((c: any) => c.category), categoryGapRatio: 0.4 } as any]}
                xAxis={[{ valueFormatter: (v: number) => compactMoney(v), tickNumber: 4 } as any]}
                series={[{ data: d.data.categories.map((c: any) => Number(c.sales)), label: "Sales", color: colors[0], valueFormatter: (v: number | null) => money(v ?? 0) }]}
                slotProps={{ legend: { hidden: true } }}
                sx={axisSx}
              />
            ) : <Skeleton variant="rounded" height={260} />}
          </Section>
        </Grid>

        {/* Outlet comparison (admin, all outlets) */}
        {d.data?.by_outlet?.length > 0 && (
          <Grid size={12}>
            <Section title="Outlets compared" subtitle="Last 7 days" sx={{ mb: 0 }}>
              <OutletCompare rows={d.data.by_outlet} color={colors[0]} />
            </Section>
          </Grid>
        )}

        {/* Top products + attention */}
        <Grid size={{ xs: 12, lg: 7 }}>
          <Section title="Top products" subtitle="Last 7 days" noPad action={<Button size="small" endIcon={<ChevronRightRoundedIcon />} onClick={() => nav("/reports")}>Reports</Button>} sx={{ height: "100%", mb: 0 }}>
            <Table
              outlined={false}
              dense
              rows={d.data?.top_products ?? null}
              empty="No sales in the last 7 days"
              cols={[
                { key: "name", label: "Product", render: (r) => <Box><Typography variant="body2" fontWeight={600}>{r.name}</Typography><Typography variant="caption" color="text.secondary">{r.sku}</Typography></Box> },
                { key: "units", label: "Units", num: true, render: (r) => qty(r.units) },
                { key: "sales", label: "Sales", num: true, render: (r) => money(r.sales, 0) },
                { key: "margin", label: "Margin", num: true, render: (r) => <MarginCell sales={r.sales} margin={r.margin} /> },
              ]}
            />
          </Section>
        </Grid>
        <Grid size={{ xs: 12, lg: 5 }}>
          <Section title="Needs attention" sx={{ height: "100%", mb: 0 }} noPad>
            {d.data ? <Attention data={d.data} onGo={nav} /> : <Box sx={{ p: 2 }}><Skeleton height={200} /></Box>}
          </Section>
        </Grid>

        {/* Recent sales */}
        <Grid size={12}>
          <Section title="Recent bills" noPad sx={{ mb: 0 }}>
            <Table
              outlined={false}
              dense
              rows={d.data?.recent_sales ?? null}
              cols={[
                { key: "bill", label: "Bill", render: (r) => <Typography variant="body2" fontWeight={600}>{r.outlet}-{r.bill_no}</Typography> },
                { key: "created_at", label: "Time", render: (r) => when(r.created_at) },
                { key: "cashier", label: "Cashier" },
                { key: "customer", label: "Customer", render: (r) => r.customer || <Typography variant="body2" color="text.disabled">Walk-in</Typography> },
                { key: "grand_total", label: "Total", num: true, render: (r) => <Typography variant="body2" fontWeight={600}>{money(r.grand_total)}</Typography> },
              ]}
            />
          </Section>
        </Grid>
      </Grid>
    </Box>
  );
}

function MarginCell({ sales, margin }: { sales: any; margin: any }) {
  const pct = Number(sales) ? (Number(margin) / Number(sales)) * 100 : 0;
  return (
    <Stack direction="row" spacing={1} alignItems="center" justifyContent="flex-end">
      <Typography variant="body2">{money(margin, 0)}</Typography>
      <Chip size="small" label={`${pct.toFixed(0)}%`} variant="outlined" sx={{ height: 20, fontSize: 11 }} />
    </Stack>
  );
}

function PaymentMix({ rows, colors }: { rows: any[]; colors: string[] }) {
  const total = rows.reduce((s, r) => s + Number(r.amount), 0);
  if (!rows.length) return <Typography color="text.secondary" variant="body2">No payments yet.</Typography>;
  const data = rows.map((r) => ({ id: r.method, value: Number(r.amount), label: METHOD_LABEL[r.method] || r.method, color: colors[METHOD_SLOT[r.method] ?? 5] }));
  return (
    <Stack alignItems="center" spacing={2}>
      <Box sx={{ position: "relative" }}>
        <PieChart
          width={220}
          height={220}
          margin={{ top: 0, bottom: 0, left: 0, right: 0 }}
          series={[{ data, innerRadius: 68, outerRadius: 104, paddingAngle: 1.5, cornerRadius: 4, valueFormatter: (v) => money(v.value) }]}
          slotProps={{ legend: { hidden: true } }}
        />
        <Stack alignItems="center" justifyContent="center" sx={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
          <Typography variant="caption" color="text.secondary">Total</Typography>
          <Typography variant="h6">{compactMoney(total)}</Typography>
        </Stack>
      </Box>
      <Stack spacing={1} sx={{ width: "100%" }}>
        {data.map((p) => (
          <Stack key={p.id} direction="row" alignItems="center" spacing={1.25}>
            <Box sx={{ width: 10, height: 10, borderRadius: "3px", bgcolor: p.color, flexShrink: 0 }} />
            <Typography variant="body2" sx={{ flex: 1 }}>{p.label}</Typography>
            <Typography variant="body2" color="text.secondary">{((p.value / total) * 100).toFixed(0)}%</Typography>
            <Typography variant="body2" fontWeight={600} sx={{ minWidth: 84, textAlign: "right" }}>{compactMoney(p.value)}</Typography>
          </Stack>
        ))}
      </Stack>
    </Stack>
  );
}

function OutletCompare({ rows, color }: { rows: any[]; color: string }) {
  const max = Math.max(...rows.map((r) => Number(r.sales)), 1);
  return (
    <Stack spacing={2}>
      {rows.map((r) => (
        <Box key={r.outlet}>
          <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
            <Typography variant="body2" fontWeight={600}>{r.outlet} · {r.name}</Typography>
            <Typography variant="body2"><b>{money(r.sales, 0)}</b> <Typography component="span" variant="caption" color="text.secondary">· {r.bills} bills</Typography></Typography>
          </Stack>
          <Box sx={{ height: 10, borderRadius: 5, bgcolor: "action.hover", overflow: "hidden" }}>
            <Box sx={{ height: "100%", width: `${(Number(r.sales) / max) * 100}%`, bgcolor: color, borderRadius: 5 }} />
          </Box>
        </Box>
      ))}
    </Stack>
  );
}

function Attention({ data, onGo }: { data: any; onGo: (to: string) => void }) {
  const theme = useTheme();
  const a = data.attention;
  const item = (icon: ReactNode, color: "warning" | "error" | "info" | "primary" | "success", primary: ReactNode, secondary: ReactNode, to?: string) => (
    <ListItem disablePadding>
      <ListItemButton onClick={to ? () => onGo(to) : undefined} disabled={!to} sx={{ borderRadius: 2, "&.Mui-disabled": { opacity: 1 } }}>
        <ListItemAvatar>
          <Avatar variant="rounded" sx={{ bgcolor: alpha(theme.palette[color].main, 0.12), color: `${color}.main`, borderRadius: 2.5 }}>{icon}</Avatar>
        </ListItemAvatar>
        <ListItemText primary={primary} secondary={secondary} primaryTypographyProps={{ fontWeight: 600 }} />
        {to && <ChevronRightRoundedIcon color="action" />}
      </ListItemButton>
    </ListItem>
  );
  return (
    <Box sx={{ px: 1, pb: 1 }}>
      <List dense>
        {item(<WarehouseRoundedIcon />, data.kpis.low_stock_count ? "warning" : "success",
          `${data.kpis.low_stock_count} items low on stock`,
          data.low_stock.slice(0, 3).map((l: any) => `${l.name} (${data.scope === "all" ? `${l.outlet} ` : ""}${qty(l.qty_on_hand)} left)`).join(", ") || "Everything is above its reorder level",
          "/inventory")}
        {item(<AccessTimeRoundedIcon />, a.open_shifts.length ? "info" : "success",
          `${a.open_shifts.length} open shift${a.open_shifts.length === 1 ? "" : "s"}`,
          a.open_shifts.map((s: any) => `${s.cashier} (${s.outlet})`).join(", ") || "No tills open", "/day-close")}
        {item(<PauseCircleRoundedIcon />, a.held_bills ? "warning" : "success", `${a.held_bills} held bill${a.held_bills === 1 ? "" : "s"}`,
          a.held_bills ? "Resume or void before closing the day" : "Nothing on hold")}
        {item(<ReportProblemRoundedIcon />, a.exceptions_24h ? "error" : "success", `${a.exceptions_24h} exceptions in 24 h`,
          "Overrides, returns, cash variances, stock adjustments", "/reports")}
        {item(<LocalShippingRoundedIcon />, "primary", `${a.pending_pos} purchase order${a.pending_pos === 1 ? "" : "s"} awaiting delivery`, "Sent or partly received", "/purchasing")}
      </List>
      <Stack direction="row" spacing={2} sx={{ px: 2, pb: 1, pt: 0.5 }}>
        <MiniStat icon={<Inventory2RoundedIcon fontSize="small" />} label="Stock value at cost" value={compactMoney(data.kpis.stock_value)} />
        <MiniStat icon={<PeopleAltRoundedIcon fontSize="small" />} label="Customers today" value={data.kpis.customers_today} />
      </Stack>
    </Box>
  );
}

function MiniStat({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <Card sx={{ flex: 1, bgcolor: "action.hover", border: 0 }}>
      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ p: 1.5 }}>
        <Box sx={{ color: "text.secondary", display: "flex" }}>{icon}</Box>
        <Box>
          <Typography variant="caption" color="text.secondary">{label}</Typography>
          <Typography variant="subtitle2">{value}</Typography>
        </Box>
      </Stack>
    </Card>
  );
}
