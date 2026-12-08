import AdminPanelSettingsRoundedIcon from "@mui/icons-material/AdminPanelSettingsRounded";
import AssessmentRoundedIcon from "@mui/icons-material/AssessmentRounded";
import AssignmentReturnRoundedIcon from "@mui/icons-material/AssignmentReturnRounded";
import CategoryRoundedIcon from "@mui/icons-material/CategoryRounded";
import DarkModeRoundedIcon from "@mui/icons-material/DarkModeRounded";
import DashboardRoundedIcon from "@mui/icons-material/DashboardRounded";
import EventAvailableRoundedIcon from "@mui/icons-material/EventAvailableRounded";
import Inventory2RoundedIcon from "@mui/icons-material/Inventory2Rounded";
import LightModeRoundedIcon from "@mui/icons-material/LightModeRounded";
import LocalShippingRoundedIcon from "@mui/icons-material/LocalShippingRounded";
import LogoutRoundedIcon from "@mui/icons-material/LogoutRounded";
import MenuRoundedIcon from "@mui/icons-material/MenuRounded";
import PeopleAltRoundedIcon from "@mui/icons-material/PeopleAltRounded";
import PointOfSaleRoundedIcon from "@mui/icons-material/PointOfSaleRounded";
import ReceiptLongRoundedIcon from "@mui/icons-material/ReceiptLongRounded";
import ScheduleRoundedIcon from "@mui/icons-material/ScheduleRounded";
import StorefrontRoundedIcon from "@mui/icons-material/StorefrontRounded";
import {
  alpha, AppBar, Avatar, Box, CircularProgress, Divider, Drawer, IconButton, List, ListItemButton, ListItemIcon,
  ListItemText, ListSubheader, Menu, MenuItem, Stack, TextField, Toolbar, Tooltip, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import { ReactNode, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { can, useAuth } from "./auth";
import Admin from "./pages/Admin";
import Bills from "./pages/Bills";
import Catalog from "./pages/Catalog";
import Customers from "./pages/Customers";
import Dashboard from "./pages/Dashboard";
import DayClose from "./pages/DayClose";
import Inventory from "./pages/Inventory";
import Login from "./pages/Login";
import Purchasing from "./pages/Purchasing";
import Reports from "./pages/Reports";
import Returns from "./pages/Returns";
import Shift from "./pages/Shift";
import Till from "./pages/Till";
import { useColorMode } from "./theme";

const DRAWER = 248;

type NavItem = { to: string; label: string; icon: ReactNode; group: string; show: boolean; el: ReactNode };

export default function App() {
  const { user, ready, logout, outlets, outletId, setOutletId } = useAuth();
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up("md"));
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const { mode, toggle } = useColorMode();
  const loc = useLocation();
  const nav = useNavigate();

  if (!ready)
    return (
      <Stack alignItems="center" justifyContent="center" sx={{ height: "100%" }}>
        <CircularProgress />
      </Stack>
    );
  if (!user) return <Login />;

  const items: NavItem[] = ([
    { to: "/dashboard", label: "Dashboard", icon: <DashboardRoundedIcon />, group: "Overview", show: can.manage(user), el: <Dashboard /> },
    { to: "/till", label: "Till", icon: <PointOfSaleRoundedIcon />, group: "Sell", show: can.sell(user), el: <Till /> },
    { to: "/bills", label: "Bills", icon: <ReceiptLongRoundedIcon />, group: "Sell", show: can.sell(user), el: <Bills /> },
    { to: "/returns", label: "Returns", icon: <AssignmentReturnRoundedIcon />, group: "Sell", show: can.sell(user), el: <Returns /> },
    { to: "/shift", label: "Shift", icon: <ScheduleRoundedIcon />, group: "Sell", show: can.sell(user), el: <Shift /> },
    { to: "/customers", label: "Customers", icon: <PeopleAltRoundedIcon />, group: "Sell", show: true, el: <Customers /> },
    { to: "/inventory", label: "Inventory", icon: <Inventory2RoundedIcon />, group: "Stock", show: can.stock(user), el: <Inventory /> },
    { to: "/purchasing", label: "Receiving", icon: <LocalShippingRoundedIcon />, group: "Stock", show: can.stock(user), el: <Purchasing /> },
    { to: "/catalog", label: "Catalog", icon: <CategoryRoundedIcon />, group: "Stock", show: true, el: <Catalog /> },
    { to: "/reports", label: "Reports", icon: <AssessmentRoundedIcon />, group: "Manage", show: can.manage(user), el: <Reports /> },
    { to: "/day-close", label: "Day close", icon: <EventAvailableRoundedIcon />, group: "Manage", show: can.manage(user), el: <DayClose /> },
    { to: "/admin", label: "Admin", icon: <AdminPanelSettingsRoundedIcon />, group: "Manage", show: can.admin(user), el: <Admin /> },
  ] as NavItem[]).filter((n) => n.show);

  const groups = Array.from(new Set(items.map((i) => i.group)));
  const outlet = outlets.find((o) => o.outlet_id === outletId);
  const current = items.find((i) => loc.pathname.startsWith(i.to));
  const initials = user.name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

  const drawer = (
    <Stack sx={{ height: "100%" }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ px: 2.5, height: 64 }}>
        <Avatar variant="rounded" sx={{ bgcolor: "primary.main", color: "primary.contrastText", width: 36, height: 36, borderRadius: 2.5 }}>
          <StorefrontRoundedIcon fontSize="small" />
        </Avatar>
        <Box>
          <Typography variant="subtitle1" lineHeight={1.1}>Retail Shop</Typography>
          <Typography variant="caption" color="text.secondary">{outlet ? outlet.name : "All outlets"}</Typography>
        </Box>
      </Stack>
      <Box sx={{ flex: 1, overflowY: "auto", px: 1.5 }}>
        {groups.map((g) => (
          <List key={g} dense subheader={<ListSubheader disableSticky sx={{ bgcolor: "transparent", lineHeight: "32px", fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" }}>{g}</ListSubheader>}>
            {items.filter((i) => i.group === g).map((i) => {
              const active = current?.to === i.to;
              return (
                <ListItemButton
                  key={i.to}
                  selected={active}
                  onClick={() => { nav(i.to); setMobileOpen(false); }}
                  sx={{
                    mb: 0.25, py: 0.9,
                    "&.Mui-selected": { bgcolor: alpha(theme.palette.primary.main, 0.12), color: "primary.main" },
                    "&.Mui-selected:hover": { bgcolor: alpha(theme.palette.primary.main, 0.18) },
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 36, color: active ? "primary.main" : "text.secondary" }}>{i.icon}</ListItemIcon>
                  <ListItemText primary={i.label} primaryTypographyProps={{ fontWeight: active ? 700 : 500, fontSize: 14 }} />
                </ListItemButton>
              );
            })}
          </List>
        ))}
      </Box>
      <Divider />
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ p: 2 }}>
        <Avatar sx={{ width: 34, height: 34, fontSize: 14, bgcolor: alpha(theme.palette.primary.main, 0.15), color: "primary.main" }}>{initials}</Avatar>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="body2" fontWeight={600} noWrap>{user.name}</Typography>
          <Typography variant="caption" color="text.secondary">{user.role.charAt(0) + user.role.slice(1).toLowerCase()}</Typography>
        </Box>
        <Tooltip title="Sign out">
          <IconButton size="small" onClick={logout} aria-label="Sign out"><LogoutRoundedIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Stack>
    </Stack>
  );

  return (
    <Box sx={{ display: "flex", minHeight: "100%" }}>
      <Drawer
        variant={desktop ? "permanent" : "temporary"}
        open={desktop || mobileOpen}
        onClose={() => setMobileOpen(false)}
        sx={{ width: DRAWER, flexShrink: 0, "& .MuiDrawer-paper": { width: DRAWER, borderRight: 1, borderColor: "divider", bgcolor: "background.paper" } }}
      >
        {drawer}
      </Drawer>
      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <AppBar position="sticky" color="inherit" elevation={0} sx={{ borderBottom: 1, borderColor: "divider", bgcolor: alpha(theme.palette.background.default, 0.8), backdropFilter: "blur(10px)" }}>
          <Toolbar sx={{ gap: 1.5, minHeight: "64px !important" }}>
            {!desktop && (
              <IconButton edge="start" onClick={() => setMobileOpen(true)} aria-label="Open menu"><MenuRoundedIcon /></IconButton>
            )}
            <Typography variant="h6" sx={{ flex: 1, fontSize: 17 }} noWrap>{current?.label}</Typography>
            {user.role === "ADMIN" ? (
              <TextField
                select
                size="small"
                value={outletId ?? ""}
                onChange={(e) => { setOutletId(Number(e.target.value) || null); window.location.reload(); }}
                sx={{ minWidth: 200 }}
                slotProps={{ htmlInput: { "aria-label": "Outlet" }, input: { startAdornment: <StorefrontRoundedIcon fontSize="small" sx={{ mr: 1, color: "text.secondary" }} /> } }}
              >
                {outlets.map((o) => <MenuItem key={o.outlet_id} value={o.outlet_id}>{o.code} · {o.name}</MenuItem>)}
              </TextField>
            ) : (
              outlet && <Typography variant="body2" color="text.secondary" sx={{ display: { xs: "none", sm: "block" } }}>{outlet.code} · {outlet.name}</Typography>
            )}
            <Tooltip title={mode === "dark" ? "Light mode" : "Dark mode"}>
              <IconButton onClick={toggle} aria-label="Toggle colour mode">{mode === "dark" ? <LightModeRoundedIcon /> : <DarkModeRoundedIcon />}</IconButton>
            </Tooltip>
            <IconButton onClick={(e) => setMenu(e.currentTarget)} aria-label="Account" sx={{ p: 0.5 }}>
              <Avatar sx={{ width: 32, height: 32, fontSize: 13, bgcolor: "primary.main", color: "primary.contrastText" }}>{initials}</Avatar>
            </IconButton>
            <Menu anchorEl={menu} open={!!menu} onClose={() => setMenu(null)} anchorOrigin={{ vertical: "bottom", horizontal: "right" }} transformOrigin={{ vertical: "top", horizontal: "right" }}>
              <Box sx={{ px: 2, py: 1 }}>
                <Typography fontWeight={600}>{user.name}</Typography>
                <Typography variant="caption" color="text.secondary">@{user.username}</Typography>
              </Box>
              <Divider />
              <MenuItem onClick={logout}><ListItemIcon><LogoutRoundedIcon fontSize="small" /></ListItemIcon>Sign out</MenuItem>
            </Menu>
          </Toolbar>
        </AppBar>
        <Box component="main" sx={{ flex: 1, p: { xs: 2, md: 3.5 }, maxWidth: 1480, width: "100%", mx: "auto" }}>
          <Routes>
            {items.map((n) => <Route key={n.to} path={n.to} element={n.el} />)}
            <Route path="*" element={<Navigate to={items[0].to} replace />} />
          </Routes>
        </Box>
      </Box>
    </Box>
  );
}
