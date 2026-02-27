# NAS100 Proxy - Railway Production Deployment

## Quick Deploy (5 minutes)

### Step 1: Install Railway CLI
```bash
npm install -g @railway/cli
```

### Step 2: Login to Railway
```bash
railway login
```

### Step 3: Deploy from nas100_live_data folder
```bash
cd nas100_live_data
railway init
railway up
```

### Step 4: Get your URL
```bash
railway domain
```
This gives you a URL like: `https://nas100-proxy-production.up.railway.app`

---

## Environment Variables (Set in Railway Dashboard)

| Variable | Value | Required |
|----------|-------|----------|
| `PORT` | `3456` | ✅ Yes |
| `ALLOWED_ORIGINS` | `https://yourapp.vercel.app` | ⚠️ For production |

To set variables:
```bash
railway variables set PORT=3456
railway variables set ALLOWED_ORIGINS=https://yourapp.vercel.app
```

---

## Frontend Configuration

After deploying, set this in your Vercel/Netlify environment:

| Variable | Value |
|----------|-------|
| `VITE_NAS100_API_URL` | `https://your-railway-url.up.railway.app` |

---

## Verify Deployment

```bash
curl https://your-railway-url.up.railway.app/health
# Should return: {"status":"ok","service":"NAS100 Data Proxy",...}
```

---

## Cost

| Usage | Cost |
|-------|------|
| Free tier | 500 hours/month (~21 days 24/7) |
| Hobby plan | $5/month unlimited |

---

## Files Created for Railway

- `package.json` - Dependencies and start script
- `railway.toml` - Deployment configuration
- `.railwayignore` - Files to exclude

All ready! Just run `railway up` from the `nas100_live_data` folder.
