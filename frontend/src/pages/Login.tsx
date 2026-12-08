import Inventory2RoundedIcon from "@mui/icons-material/Inventory2Rounded";
import InsightsRoundedIcon from "@mui/icons-material/InsightsRounded";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import PointOfSaleRoundedIcon from "@mui/icons-material/PointOfSaleRounded";
import StorefrontRoundedIcon from "@mui/icons-material/StorefrontRounded";
import VisibilityOffRoundedIcon from "@mui/icons-material/VisibilityOffRounded";
import VisibilityRoundedIcon from "@mui/icons-material/VisibilityRounded";
import { Alert, alpha, Avatar, Box, Button, IconButton, InputAdornment, Stack, TextField, Typography, useTheme } from "@mui/material";
import { FormEvent, useState } from "react";
import { useAuth } from "../auth";

export default function Login() {
  const { login } = useAuth();
  const theme = useTheme();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const features = [
    { icon: <PointOfSaleRoundedIcon />, title: "Fast checkout", text: "Scan, split payments and print receipts in seconds." },
    { icon: <Inventory2RoundedIcon />, title: "Stock you can trust", text: "Every movement is on an append-only ledger." },
    { icon: <InsightsRoundedIcon />, title: "Live insight", text: "Sales, margins and exceptions at a glance." },
  ];

  return (
    <Box sx={{ minHeight: "100%", display: "grid", gridTemplateColumns: { xs: "1fr", md: "1.1fr 1fr" } }}>
      <Box
        sx={{
          display: { xs: "none", md: "flex" }, flexDirection: "column", justifyContent: "space-between", p: 6, color: "#fff",
          background: `radial-gradient(1200px 600px at -10% -10%, ${alpha("#a5b4fc", 0.45)}, transparent 60%), linear-gradient(135deg, #312e81 0%, #4f46e5 55%, #0d9488 120%)`,
        }}
      >
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Avatar variant="rounded" sx={{ bgcolor: alpha("#fff", 0.18), borderRadius: 2.5 }}><StorefrontRoundedIcon /></Avatar>
          <Typography variant="h6">Retail Shop</Typography>
        </Stack>
        <Box sx={{ maxWidth: 460 }}>
          <Typography variant="h3" fontWeight={700} letterSpacing="-0.03em" lineHeight={1.1}>Run every counter from one place.</Typography>
          <Stack spacing={2.5} sx={{ mt: 5 }}>
            {features.map((f) => (
              <Stack key={f.title} direction="row" spacing={2} alignItems="flex-start">
                <Avatar variant="rounded" sx={{ bgcolor: alpha("#fff", 0.14), borderRadius: 2.5 }}>{f.icon}</Avatar>
                <Box>
                  <Typography fontWeight={600}>{f.title}</Typography>
                  <Typography variant="body2" sx={{ opacity: 0.8 }}>{f.text}</Typography>
                </Box>
              </Stack>
            ))}
          </Stack>
        </Box>
        <Typography variant="caption" sx={{ opacity: 0.7 }}>Inventory · Customers · Daily transactions</Typography>
      </Box>

      <Stack alignItems="center" justifyContent="center" sx={{ p: 3, bgcolor: "background.default" }}>
        <Box component="form" onSubmit={submit} sx={{ width: "100%", maxWidth: 380 }}>
          <Avatar sx={{ bgcolor: alpha(theme.palette.primary.main, 0.12), color: "primary.main", mb: 2 }}><LockRoundedIcon /></Avatar>
          <Typography variant="h5">Welcome back</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>Sign in to the till or back office.</Typography>
          <Stack spacing={2}>
            <TextField label="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" fullWidth size="medium" />
            <TextField
              label="Password"
              type={show ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              fullWidth
              size="medium"
              slotProps={{
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton onClick={() => setShow(!show)} edge="end" aria-label={show ? "Hide password" : "Show password"}>
                        {show ? <VisibilityOffRoundedIcon /> : <VisibilityRoundedIcon />}
                      </IconButton>
                    </InputAdornment>
                  ),
                },
              }}
            />
            {error && <Alert severity="error" variant="outlined">{error}</Alert>}
            <Button type="submit" variant="contained" size="large" disabled={busy || !username || !password}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </Stack>
        </Box>
      </Stack>
    </Box>
  );
}
