/* Shared UI built on Material UI: formatting, data loading, tables, dialogs, product search, cards. */
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import InboxOutlinedIcon from "@mui/icons-material/InboxOutlined";
import QrCodeScannerRoundedIcon from "@mui/icons-material/QrCodeScannerRounded";
import TrendingDownRoundedIcon from "@mui/icons-material/TrendingDownRounded";
import TrendingUpRoundedIcon from "@mui/icons-material/TrendingUpRounded";
import {
  Alert as MuiAlert,
  alpha,
  Avatar,
  Box,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Skeleton,
  Stack,
  Tab,
  Table as MuiTable,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs as MuiTabs,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { api, qs } from "./api";

// Currency symbol for display only; amounts are stored as plain decimals.
export const CURRENCY = "₹";

export function money(v: any, digits = 2): string {
  const n = Number(v ?? 0);
  return `${n < 0 ? "−" : ""}${CURRENCY}${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function compactMoney(v: any): string {
  const n = Number(v ?? 0);
  if (Math.abs(n) >= 1e7) return `${CURRENCY}${(n / 1e7).toFixed(2)}Cr`;
  if (Math.abs(n) >= 1e5) return `${CURRENCY}${(n / 1e5).toFixed(2)}L`;
  if (Math.abs(n) >= 1e3) return `${CURRENCY}${(n / 1e3).toFixed(1)}k`;
  return money(n, 0);
}

export function qty(v: any): string {
  const n = Number(v ?? 0);
  return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, "");
}

export function when(v: any): string {
  if (!v) return "";
  const d = new Date(v);
  return isNaN(d.getTime()) ? String(v) : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function today(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function useLoad<T = any>(fn: () => Promise<T>, deps: any[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    fn()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(reload, [reload]);
  return { data, error, loading, reload, setData };
}

/** Wraps an async handler with busy and error state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e: any) {
      setError(e.message);
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, setError };
}

export function Alert({ kind = "error", children, onClose }: { kind?: "error" | "ok" | "info" | "warning"; children: ReactNode; onClose?: () => void }) {
  if (!children) return null;
  const severity = kind === "ok" ? "success" : kind;
  return (
    <MuiAlert severity={severity} variant="outlined" onClose={onClose} sx={{ my: 1.5 }}>
      {children}
    </MuiAlert>
  );
}

export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <Stack alignItems="center" spacing={1} sx={{ py: 6, color: "text.secondary", textAlign: "center" }}>
      <Box sx={{ opacity: 0.6, "& svg": { fontSize: 40 } }}>{icon || <InboxOutlinedIcon />}</Box>
      <Typography variant="body2">{children}</Typography>
    </Stack>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ xs: "flex-start", sm: "center" }} spacing={2} sx={{ mb: 3 }}>
      <Box>
        <Typography variant="h5" component="h1">{title}</Typography>
        {subtitle && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{subtitle}</Typography>}
      </Box>
      {actions && <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>{actions}</Stack>}
    </Stack>
  );
}

export function Section({ title, subtitle, action, children, noPad, sx }: {
  title?: ReactNode; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; noPad?: boolean; sx?: any;
}) {
  return (
    <Card sx={{ mb: 3, ...sx }}>
      {(title || action) && (
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 2.5, pt: 2.25, pb: noPad ? 1.5 : 0 }}>
          <Box>
            {title && <Typography variant="subtitle1">{title}</Typography>}
            {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
          </Box>
          {action}
        </Stack>
      )}
      {noPad ? children : <CardContent sx={{ px: 2.5, pb: "20px !important" }}>{children}</CardContent>}
    </Card>
  );
}

export function StatCard({ label, value, delta, deltaLabel, icon, color = "primary", hint }: {
  label: string; value: ReactNode; delta?: number | null; deltaLabel?: string; icon?: ReactNode;
  color?: "primary" | "secondary" | "success" | "warning" | "error" | "info"; hint?: ReactNode;
}) {
  const theme = useTheme();
  const up = (delta ?? 0) >= 0;
  return (
    <Card sx={{ height: "100%" }}>
      <CardContent sx={{ p: 2.5, "&:last-child": { pb: 2.5 } }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
          <Typography variant="body2" color="text.secondary" fontWeight={500}>{label}</Typography>
          {icon && (
            <Avatar variant="rounded" sx={{ width: 36, height: 36, borderRadius: 2.5, bgcolor: alpha(theme.palette[color].main, 0.12), color: `${color}.main` }}>
              {icon}
            </Avatar>
          )}
        </Stack>
        <Typography variant="h5" sx={{ mt: 1, fontVariantNumeric: "tabular-nums" }}>{value}</Typography>
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mt: 1, minHeight: 24 }}>
          {delta != null && (
            <Chip
              size="small"
              icon={up ? <TrendingUpRoundedIcon /> : <TrendingDownRoundedIcon />}
              label={`${up ? "+" : ""}${delta}%`}
              color={up ? "success" : "error"}
              variant="outlined"
              sx={{ height: 22, "& .MuiChip-label": { px: 0.75 }, "& .MuiChip-icon": { fontSize: 16 } }}
            />
          )}
          {(deltaLabel || hint) && <Typography variant="caption" color="text.secondary">{deltaLabel || hint}</Typography>}
        </Stack>
      </CardContent>
    </Card>
  );
}

export type Col<T> = { key: string; label: string; render?: (row: T) => ReactNode; num?: boolean; width?: number | string };

export function Table<T extends Record<string, any>>({
  rows, cols, onRow, empty = "Nothing here yet", rowKey, dense, maxHeight, outlined = true,
}: {
  rows: T[] | null; cols: Col<T>[]; onRow?: (row: T) => void; empty?: string;
  rowKey?: (row: T, i: number) => string | number; dense?: boolean; maxHeight?: number; outlined?: boolean;
}) {
  const body = !rows ? (
    <Box sx={{ p: 2 }}>{[0, 1, 2].map((i) => <Skeleton key={i} height={36} />)}</Box>
  ) : rows.length === 0 ? (
    <Empty>{empty}</Empty>
  ) : (
    <TableContainer sx={{ maxHeight }}>
      <MuiTable size={dense ? "small" : "medium"} stickyHeader>
        <TableHead>
          <TableRow>
            {cols.map((c) => (
              <TableCell key={c.key} align={c.num ? "right" : "left"} sx={{ width: c.width, whiteSpace: "nowrap" }}>{c.label}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={rowKey ? rowKey(r, i) : i} hover onClick={onRow ? () => onRow(r) : undefined} sx={{ cursor: onRow ? "pointer" : "default", "&:last-child td": { borderBottom: 0 } }}>
              {cols.map((c) => (
                <TableCell key={c.key} align={c.num ? "right" : "left"} sx={{ fontVariantNumeric: c.num ? "tabular-nums" : undefined, py: dense ? 1 : 1.25 }}>
                  {c.render ? c.render(r) : formatCell(r[c.key])}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </MuiTable>
    </TableContainer>
  );
  return outlined ? <Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden", mb: 3 }}>{body}</Paper> : body;
}

function formatCell(v: any): ReactNode {
  if (v === null || v === undefined || v === "") return <Typography component="span" color="text.disabled">—</Typography>;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export function Modal({ title, onClose, children, wide, actions }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; actions?: ReactNode }) {
  const theme = useTheme();
  const full = useMediaQuery(theme.breakpoints.down("sm"));
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth={wide ? "lg" : "sm"} fullScreen={full}>
      <DialogTitle sx={{ pr: 7, fontWeight: 700 }}>
        {title}
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: "absolute", right: 12, top: 12 }}>
          <CloseRoundedIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ borderBottom: actions ? undefined : "none" }}>{children}</DialogContent>
      {actions && <Stack direction="row" justifyContent="flex-end" spacing={1} sx={{ px: 3, py: 2 }}>{actions}</Stack>}
    </Dialog>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <Box sx={{ borderBottom: 1, borderColor: "divider", mb: 3 }}>
      <MuiTabs value={value} onChange={(_, v) => onChange(v)} variant="scrollable" allowScrollButtonsMobile>
        {tabs.map(([k, label]) => <Tab key={k} value={k} label={label} />)}
      </MuiTabs>
    </Box>
  );
}

export function StatusChip({ status }: { status: string }) {
  const map: Record<string, "default" | "primary" | "warning" | "success" | "error" | "info"> = {
    DRAFT: "default", SENT: "info", PARTIAL: "warning", CLOSED: "success", RECEIVED: "success",
    COMPLETED: "success", HELD: "warning", VOIDED: "error",
  };
  return <Chip size="small" label={status.charAt(0) + status.slice(1).toLowerCase()} color={map[status] || "default"} variant="outlined" />;
}

export type ProductHit = {
  product_id: number; sku: string; barcode: string | null; name: string; selling_price: string; cost_price: string;
  tax_rate: string; qty_on_hand: string | null; is_batch_tracked: boolean; unit: string;
};

/** Scan or type: Enter on an exact barcode or SKU picks it at once; otherwise pick from the list. */
export function ProductSearch({ onPick, placeholder = "Scan barcode or search products", autoFocus, inputRef, size = "small" }: {
  onPick: (p: ProductHit) => void; placeholder?: string; autoFocus?: boolean; inputRef?: React.RefObject<HTMLInputElement>; size?: "small" | "medium";
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ProductHit[]>([]);
  const [active, setActive] = useState(0);
  const [msg, setMsg] = useState("");
  const own = useRef<HTMLInputElement>(null);
  const ref = inputRef || own;
  const seq = useRef(0);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setHits([]);
      return;
    }
    const n = ++seq.current;
    const t = setTimeout(() => {
      api.get<ProductHit[]>(`/products${qs({ q: term, limit: 12 })}`).then((r) => {
        if (n === seq.current) {
          setHits(r);
          setActive(0);
        }
      }).catch(() => {});
    }, 150);
    return () => clearTimeout(t);
  }, [q]);

  const pick = (p: ProductHit) => {
    onPick(p);
    setQ("");
    setHits([]);
    setMsg("");
    ref.current?.focus();
  };

  const onKey = async (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, hits.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const term = q.trim();
      if (!term) return;
      // Enter consumes the box at once, like a scanner expects: the next scan can start
      // typing while this one is still being looked up.
      const listed = hits[active];
      setQ("");
      setHits([]);
      seq.current++;
      let found: ProductHit | undefined;
      try {
        const exact = await api.get<ProductHit[]>(`/products${qs({ barcode: term })}`);
        if (exact.length === 1) found = exact[0];
      } catch {
        /* fall through to the list */
      }
      found = found || listed;
      if (found) {
        onPick(found);
        setMsg("");
      } else {
        setMsg(`No product matches “${term}”`);
        setQ((cur) => (cur === "" ? term : cur));
      }
    } else if (e.key === "Escape") {
      setHits([]);
    }
  };

  return (
    <Box sx={{ position: "relative", flex: 1, minWidth: 240 }}>
      <TextField
        fullWidth
        size={size}
        inputRef={ref}
        value={q}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => {
          setQ(e.target.value);
          setMsg("");
        }}
        onKeyDown={onKey}
        onBlur={() => setTimeout(() => setHits([]), 150)}
        error={!!msg}
        helperText={msg || undefined}
        autoComplete="off"
        slotProps={{
          htmlInput: { "aria-label": placeholder },
          input: { startAdornment: <InputAdornment position="start"><QrCodeScannerRoundedIcon fontSize="small" /></InputAdornment> },
        }}
      />
      {hits.length > 0 && (
        <Paper elevation={8} sx={{ position: "absolute", left: 0, right: 0, top: "calc(100% + 6px)", zIndex: 1300, maxHeight: 380, overflowY: "auto", borderRadius: 3, border: 1, borderColor: "divider" }}>
          <List dense role="listbox" sx={{ p: 0.75 }}>
            {hits.map((h, i) => (
              <ListItemButton key={h.product_id} selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(h); }}>
                <ListItemText
                  primary={h.name}
                  secondary={`${h.sku}${h.qty_on_hand != null ? ` · ${qty(h.qty_on_hand)} in stock` : ""}`}
                  primaryTypographyProps={{ fontWeight: 600 }}
                />
                <Typography variant="body2" fontWeight={600} sx={{ ml: 2 }}>{money(h.selling_price)}</Typography>
              </ListItemButton>
            ))}
          </List>
        </Paper>
      )}
    </Box>
  );
}
