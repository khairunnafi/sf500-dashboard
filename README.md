# AM100 Hydroponic Monitoring & Automation Dashboard

> A production-ready IoT farm automation system for real-time hydroponic monitoring and control

A comprehensive real-time hydroponic monitoring dashboard built with React, TypeScript, and Supabase integration. AM100 provides professional-grade monitoring, automation, and control capabilities for hydroponic farming operations with multi-device support, role-based access control, and progressive web app capabilities.

---

## Table of Contents

- [About](#about)
- [Features](#features)
- [Technology Stack](#technology-stack)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Usage](#usage)
- [Deployment](#deployment)
- [Access URLs](#-access-urls)
- [Project Structure](#project-structure)
- [Database Schema](#database-schema)
- [MQTT Topics & Messages](#mqtt-topics--messages)
- [API Reference](#api-reference)
- [Development Guide](#development-guide)
- [Scripts Reference](#scripts-reference)
- [Contributing](#contributing)
- [License](#license)
- [Support](#support)

---

## About

AM100 is a **full-featured real-time hydroponic farm monitoring and automation dashboard** designed for commercial and research hydroponic operations. It combines real-time sensor data from MQTT-enabled devices with a powerful web interface for monitoring, control, and automation.

### Key Capabilities

- **Real-Time Monitoring**: Live EC (Electrical Conductivity), temperature, and water level tracking
- **Automated Control**: Schedule-based and threshold-based relay automation for fertigation and environmental control
- **Multi-Device Support**: Manage multiple hydroponic systems from a single dashboard
- **Role-Based Access**: Admin and user roles with appropriate permissions
- **Progressive Web App**: Install on mobile devices, works offline with cached data
- **Data Analytics**: Historical data tracking, charts, and CSV export for analysis

### Use Cases

- Commercial hydroponic farms
- Research facilities and universities
- Indoor farming operations
- Greenhouse management
- Aquaponics systems
- Vertical farming operations

---

## Features

### Real-Time Monitoring

#### EC (Electrical Conductivity) Monitoring
- Live EC values displayed in mS/cm with µS/cm conversion
- Configurable min/max threshold alerts per device
- Target EC value setting for auto-dosing systems
- Real-time line charts with 24-hour history
- Color-coded status indicators (critical/warning/normal)
- Automatic threshold alarm notifications

#### Water Level Monitoring
- Tank height monitoring in mmH₂O with percentage conversion
- Customizable tank height calibration (saved per device)
- Low and critical level warnings
- Visual fill gauge indicator
- Automatic alerts when water drops below threshold

#### Temperature Monitoring
- Water temperature readings in °C
- Configurable temperature thresholds
- Real-time threshold alerts

#### MQTT Real-Time Integration
- Connects to EMQX broker via WebSocket
- Topic format: `am100/{deviceSuffix}/data`
- Maintains 50-item rolling history buffer
- Caches last values in localStorage for offline resilience
- Automatic device suffix derivation from device name

### Automation & Control

#### Manual Relay Control
- 4 independent relays per device
- Individual on/off buttons for each relay
- Custom relay naming (stored in localStorage)
- Real-time MQTT command publishing
- Command format: `dtu/{deviceMAC}/relay` with payloads like `R1ON`, `R2OFF`

#### Timer-Based Fertigation
- Duration-based automation (configurable in seconds)
- Pause/Resume functionality during active fertigation
- Auto-stop after specified duration
- Visual countdown timer
- Activity logging for all relay actions

#### Auto-Dosing Feature
- Automatic nutrient solution EC adjustment
- Target EC value configuration per device
- Database-backed configuration persistence
- Toggle on/off per device

#### Schedule Management
- Create named schedules for each relay
- Time-based execution (hour:minute format)
- Duration-based relay activation
- Recurring patterns:
  - Daily execution
  - Weekdays only (Mon-Fri)
  - Weekends only (Sat-Sun)
  - Custom day selection (individual days)
- Enable/disable schedules without deletion
- Edit and delete schedule capabilities
- Pagination for large schedule lists
- Per-device schedule isolation

### Device Management

#### Multi-Device Support
- Register and manage multiple devices per user account
- Quick device switching on dashboard
- Device-specific configuration persistence
- Device linking via MAC address or device name
- Device removal/unlinking from account

#### Device Registration Methods
1. **QR Code Scanning** - Scan device labels for instant setup
2. **WiFi Hotspot Provisioning** - Connect to device hotspot and configure WiFi credentials
3. **Manual Entry** - Enter MAC address or device name directly

#### Device Information Tracking
- MAC address (unique identifier)
- Device name and location
- Online/offline/pending/maintenance status
- Firmware version
- Installation date and timestamp
- Last seen timestamp
- Sensor count

### User Management

#### Role-Based Access Control (RBAC)
- **Admin Role**: Full system access, user management, device management
- **User Role**: Standard dashboard access, device registration, monitoring

#### User Profile Management
- Editable full name, city, and state/province
- Email address (read-only after signup)
- Role display and status
- Email verification status tracking
- Last updated timestamp
- Profile picture placeholder (upload feature planned)

#### Admin Panel (Admin Only)
- Create new users with email and password
- Edit user profiles (name, role, phone, location)
- Delete user accounts
- Filter users by role and status
- Search users by email or name
- Password validation (minimum 8 characters)

### Notifications & Alerts

#### Browser Push Notifications
- Real-time threshold alerts
- EC level alerts (high/low)
- Temperature alerts (high/low threshold violations)
- Water level alerts (critical and high levels)
- 5-minute cooldown per alert type to prevent spam
- Notification tags for grouping related alerts
- Custom notification sounds and vibrations
- Requires user interaction for critical alerts
- Permission-based with one-time consent

#### Activity Logging
- Tracks all user actions (relay control, schedule execution)
- Timestamps for all events
- Activity history display on dashboard
- Audit trail for compliance and troubleshooting

### Data & Analytics

#### Historical Data Tracking
- 24-hour rolling history in `history_24h` table
- Sensor readings with precise timestamps
- Historical data visualization in charts
- Real-time chart updates

#### CSV Export Functionality
- Select custom date ranges for export
- Quick select buttons (7 days, 30 days, 90 days, etc.)
- Export includes: Timestamp, EC, Water Level, Water Temperature
- Batch download (1000 records at a time)
- Automatic file naming: `sensor-data-{startDate}_to_{endDate}.csv`

### Progressive Web App (PWA)

#### Installation & Offline Support
- Install to home screen on mobile devices
- Works offline with cached sensor data
- Service worker integration via vite-plugin-pwa
- Workbox for advanced caching strategies
- Automatic app updates with skipWaiting
- Splash screen and app icons
- Standalone display mode

#### PWA Features
- Background sync for offline actions
- Push notification support
- App shortcuts for quick dashboard access
- Optimized asset caching (1-year cache for static files)
- Google Fonts caching strategy

### Authentication & Security

#### Supabase Authentication
- Email/password login system
- User signup with email verification
- Forgot password flow with email reset links
- Password reset via secure token
- Session persistence across browser restarts
- Automatic token refresh
- Secure session storage
- Protected routes with authentication guards

---

## Technology Stack

| Category | Technology | Version |
|----------|-----------|---------|
| **Frontend Framework** | React | 18.3.1 |
| **Language** | TypeScript | 5.5.3 |
| **Build Tool** | Vite | 5.4.1 |
| **Build Plugin** | @vitejs/plugin-react-swc | 3.5.0 |
| **Database & Backend** | Supabase (PostgreSQL) | 2.57.4 |
| **Real-Time Communication** | MQTT | 5.14.1 |
| **Authentication** | Supabase Auth | Built-in |
| **UI Component Library** | Radix UI | Multiple packages |
| **UI Framework** | shadcn/ui | Latest |
| **Styling** | Tailwind CSS | 3.4.18 |
| **CSS Utilities** | tailwind-merge, tailwindcss-animate | Latest |
| **State Management** | React Query (@tanstack/react-query) | 5.56.2 |
| **Routing** | React Router DOM | 6.26.2 |
| **Forms** | React Hook Form | 7.53.0 |
| **Validation** | Zod | 3.23.8 |
| **Charts** | Recharts | 2.15.0 |
| **Date Utilities** | date-fns | 3.6.0 |
| **Notifications** | Sonner | 1.5.0 |
| **QR Code** | html5-qrcode | 2.3.8 |
| **Themes** | next-themes | 0.3.0 |
| **PWA** | vite-plugin-pwa, workbox-window | 1.1.0, 7.3.0 |
| **Utilities** | clsx, class-variance-authority | Latest |
| **Containerization** | Docker, Docker Compose | Latest |
| **Web Server** | Nginx (Alpine) | Latest |
| **CI/CD** | GitHub Actions | N/A |
| **Deployment Platforms** | Railway, GitHub Pages | N/A |

---

## Prerequisites

Before installing AM100, ensure you have the following:

### Required Software
- **Node.js**: Version 20 or higher (20.x recommended)
- **npm**: Version 10 or higher (comes with Node.js 20)
- **Git**: For cloning the repository

### For Docker Deployment (Optional)
- **Docker**: Latest stable version
- **Docker Compose**: Version 2.0 or higher

### Cloud Services
- **Supabase Account**: Free tier available at [supabase.com](https://supabase.com)
- **MQTT Broker Access**: Default uses broker.emqx.io (public), or configure your own

### System Requirements
- **Development**: 2GB+ free disk space, 4GB+ RAM recommended
- **Production (Docker)**: 1GB+ RAM, 2GB+ disk space

---

## Installation

### Local Development Setup

#### 1. Clone the Repository

```bash
git clone https://gitlab.redtone.com/iot/iotmonitoring.git
cd iotmonitoring
```

#### 2. Install Dependencies

```bash
npm install
```

#### 3. Configure Supabase

Edit `src/lib/supabase.ts` and update with your Supabase credentials:

```typescript
const supabaseUrl = "YOUR_SUPABASE_URL";
const supabaseAnonKey = "YOUR_SUPABASE_ANON_KEY";
```

**Note**: For production, use environment variables instead of hardcoding credentials.

#### 4. Set Up Supabase Database

Create the following tables in your Supabase project (see [Database Schema](#database-schema) section for details):
- `user_profiles`
- `device_management`
- `sensor_metrics`
- `sensor_config`
- `relay_schedules`
- `history_24h`
- `activity_log`

#### 5. Run Development Server

```bash
npm run dev
```

The application will start at `http://localhost:5173` (default Vite port).

---

### Docker Setup

#### 1. Using Docker Compose (Recommended)

```bash
# Build and run the container
docker-compose up --build

# Run in detached mode
docker-compose up -d --build
```

Access the application at: `http://localhost:6265/am100`

#### 2. Using Docker Commands

```bash
# Build the image
docker build -t am100-dashboard .

# Run the container
docker run -d \
  --name am100-dashboard \
  -p 6265:80 \
  -e NODE_ENV=production \
  am100-dashboard
```

#### 3. Stop and Remove

```bash
# Using Docker Compose
docker-compose down

# Using Docker
docker stop am100-dashboard
docker rm am100-dashboard
```

---

## Configuration

### Supabase Setup

#### 1. Create Supabase Project
1. Sign up at [supabase.com](https://supabase.com)
2. Create a new project
3. Note your project URL and anon key from Settings > API

#### 2. Database Tables

Run the following SQL in Supabase SQL Editor to create required tables:

```sql
-- User Profiles Table
CREATE TABLE user_profiles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id),
  full_name TEXT,
  email TEXT UNIQUE,
  role TEXT DEFAULT 'user',
  device TEXT[],
  city TEXT,
  state TEXT,
  status TEXT DEFAULT 'active',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Device Management Table
CREATE TABLE device_management (
  id SERIAL PRIMARY KEY,
  mac TEXT UNIQUE NOT NULL,
  device TEXT NOT NULL,
  location TEXT,
  status TEXT DEFAULT 'pending',
  firmware_version TEXT,
  installed_at TIMESTAMPTZ DEFAULT NOW(),
  last_seen TIMESTAMPTZ,
  sensor_count INTEGER DEFAULT 0,
  auto_dosing BOOLEAN DEFAULT false,
  ec_target DECIMAL(5,2),
  dosing_time INTEGER
);

-- Sensor Metrics Table
CREATE TABLE sensor_metrics (
  id SERIAL PRIMARY KEY,
  device TEXT NOT NULL,
  sensor_id TEXT NOT NULL,
  ec_val DECIMAL(5,2),
  waterlevel DECIMAL(6,2),
  watertemp DECIMAL(4,1),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Sensor Config Table
CREATE TABLE sensor_config (
  id SERIAL PRIMARY KEY,
  device TEXT NOT NULL,
  sensor_id TEXT NOT NULL,
  min_thres DECIMAL(5,2),
  max_thres DECIMAL(5,2),
  tank_height INTEGER,
  UNIQUE(device, sensor_id)
);

-- Relay Schedules Table
CREATE TABLE relay_schedules (
  id SERIAL PRIMARY KEY,
  schedule_name TEXT NOT NULL,
  device TEXT NOT NULL,
  relay_id TEXT NOT NULL,
  hour INTEGER NOT NULL,
  minute INTEGER NOT NULL,
  duration INTEGER NOT NULL,
  day TEXT[],
  status TEXT DEFAULT 'enabled',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 24-Hour History Table
CREATE TABLE history_24h (
  id SERIAL PRIMARY KEY,
  device TEXT NOT NULL,
  sensor_id TEXT NOT NULL,
  value JSONB,
  linechart JSONB,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Activity Log Table
CREATE TABLE activity_log (
  id SERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users(id),
  device TEXT,
  action TEXT NOT NULL,
  details JSONB,
  timestamp TIMESTAMPTZ DEFAULT NOW()
);

-- Add indexes for performance
CREATE INDEX idx_sensor_metrics_device ON sensor_metrics(device);
CREATE INDEX idx_relay_schedules_device ON relay_schedules(device);
CREATE INDEX idx_history_device ON history_24h(device);
```

#### 3. Enable Authentication

1. Go to Authentication > Settings in Supabase dashboard
2. Enable Email provider
3. Configure email templates (optional)
4. Set site URL to your deployment URL

#### 4. Row Level Security (Optional)

Enable RLS policies for production security:

```sql
-- Enable RLS
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE device_management ENABLE ROW LEVEL SECURITY;
-- Add policies as needed
```

---

### MQTT Configuration

#### Default Configuration

AM100 uses the public EMQX broker by default:

- **Broker**: `broker.emqx.io`
- **Protocol**: WebSocket (WS) in development, TLS WebSocket (WSS) in production
- **Port**: 8083 (WS), 8084 (WSS)

#### Subscribe Topics

```
am100/{deviceSuffix}/data
```

Where `{deviceSuffix}` is derived from the last 6 alphanumeric characters of the device name.

#### Publish Topics

```
dtu/{deviceMAC}/relay
```

Where `{deviceMAC}` is the device's MAC address.

#### Custom MQTT Broker

To use your own MQTT broker, edit the MQTT connection settings in your code:

```typescript
// Update broker URL in useMQTTSensorData hook
const brokerUrl = 'wss://your-broker.com:8084/mqtt';
```

---

### Environment Variables

#### Development

No environment variables required for local development. Configuration is in `src/lib/supabase.ts`.

#### Production (Docker)

| Variable | Description | Default | Required |
|----------|-------------|---------|----------|
| `NODE_ENV` | Environment mode | `production` | Yes |
| `PORT` | Container port | `80` | No |

#### Recommended for Production

Move Supabase credentials to environment variables:

```dockerfile
# Dockerfile
ENV VITE_SUPABASE_URL=your_url
ENV VITE_SUPABASE_ANON_KEY=your_key
```

Update `src/lib/supabase.ts`:

```typescript
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
```

---

## Usage

### Running Locally

#### Development Mode

```bash
npm run dev
```

Access at: `http://localhost:5173`

Features:
- Hot module replacement (HMR)
- Fast refresh
- Development mode base path: `/`

#### Production Build Locally

```bash
# Build the project
npm run build

# Preview the build
npm run preview
```

Access at: `http://localhost:4173/am100`

---

### Building for Production

#### Standard Build

```bash
npm run build
```

Output directory: `dist/`

#### Development Mode Build

```bash
npm run build:dev
```

Builds with development mode configuration (base path `/` instead of `/am100/`).

---

### Docker Deployment

#### Docker Compose (Recommended)

```bash
# Build and start
docker-compose up --build

# Run in background
docker-compose up -d --build

# View logs
docker-compose logs -f

# Stop containers
docker-compose down
```

#### Manual Docker Commands

```bash
# Build
docker build -t am100-dashboard .

# Run
docker run -d \
  --name am100-dashboard \
  -p 6265:80 \
  --restart unless-stopped \
  -e NODE_ENV=production \
  am100-dashboard

# Check health
docker ps
docker logs am100-dashboard

# Stop
docker stop am100-dashboard
docker rm am100-dashboard
```

---

## Deployment

### GitHub Pages

#### Automatic Deployment via GitHub Actions

The project includes a GitHub Actions workflow (`.github/workflows/deploy.yml`) that automatically deploys to GitHub Pages when you push to the `main` branch.

**Workflow triggers:**
- Push to `main` branch
- Manual workflow dispatch

**Steps performed:**
1. Checkout code
2. Setup Node.js 20
3. Install dependencies with `npm ci`
4. Build the PWA with `npm run build`
5. Deploy to GitHub Pages

**Configuration:**

Ensure the `homepage` field in `package.json` points to your GitHub Pages URL:

```json
{
  "homepage": "https://yourusername.github.io/am100"
}
```

#### Manual Deployment

```bash
# Build and deploy manually
npm run deploy
```

This runs `predeploy` (builds the project) and `deploy` (publishes to GitHub Pages).

---

### Railway Deployment

#### Configuration

The project includes `railway.json` for Railway platform deployment:

```json
{
  "build": {
    "builder": "DOCKERFILE",
    "dockerfilePath": "Dockerfile"
  },
  "deploy": {
    "startCommand": "/start.sh",
    "restartPolicyType": "ON_FAILURE",
    "restartPolicyMaxRetries": 10
  }
}
```

#### Deploy to Railway

1. **Connect Repository**
   - Sign up at [railway.app](https://railway.app)
   - Create new project from GitHub repo
   - Railway auto-detects Dockerfile

2. **Configure Environment**
   - Set `NODE_ENV=production`
   - Railway provides `PORT` variable automatically
   - Add Supabase credentials if using env vars

3. **Deploy**
   - Railway automatically builds and deploys on git push
   - Access via Railway-provided URL

4. **Custom Domain (Optional)**
   - Configure custom domain in Railway settings
   - Update nginx.conf if needed

---

### Docker Production Deployment

#### On a VPS/Server

1. **Install Docker & Docker Compose**

```bash
# Ubuntu/Debian
sudo apt update
sudo apt install docker.io docker-compose

# Start Docker service
sudo systemctl start docker
sudo systemctl enable docker
```

2. **Clone Repository**

```bash
git clone https://gitlab.redtone.com/iot/iotmonitoring.git
cd iotmonitoring
```

3. **Build and Run**

```bash
# Build and start
sudo docker-compose up -d --build

# Check status
sudo docker-compose ps

# View logs
sudo docker-compose logs -f am100-dashboard
```

4. **Configure Reverse Proxy (Optional)**

For production with SSL, use Nginx or Traefik as reverse proxy:

```nginx
# Nginx example
server {
    listen 80;
    server_name iot.redtone.com;

    location /am100/ {
        proxy_pass http://localhost:6265/am100/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

5. **Enable HTTPS with Let's Encrypt**

```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d iot.redtone.com
```

---

## 🌐 Access URLs

### Production

- **External URL**: https://iot.redtone.com/am100
- **Internal Server**: http://10.80.10.190:6265/am100

### Local Development

- **Local URL**: http://localhost:6265/am100 (Docker)
- **Vite Dev Server**: http://localhost:5173 (npm run dev)

---

## Project Structure

```
am100/
├── .github/
│   └── workflows/
│       └── deploy.yml           # GitHub Actions deployment workflow
├── public/                      # Static assets
│   ├── organic.gif             # App icon and favicon
│   ├── test.html              # PWA test page
│   └── pwa-verify.html        # PWA verification tool
├── src/
│   ├── components/            # React components
│   │   ├── ui/               # shadcn/ui components
│   │   ├── admin/            # Admin panel components
│   │   │   ├── UserManagement.tsx
│   │   │   ├── DeviceManagement.tsx
│   │   │   └── SensorManagement.tsx
│   │   ├── ECMonitorCard.tsx       # EC monitoring with charts
│   │   ├── WaterLevelCard.tsx      # Water level gauge
│   │   ├── RelayControlCard.tsx    # Relay control interface
│   │   ├── Schedule.tsx            # Schedule manager dialog
│   │   ├── ActivityCard.tsx        # Activity log display
│   │   ├── DashboardHeader.tsx     # Dashboard header
│   │   ├── InstallPrompt.tsx       # PWA install prompt
│   │   ├── ErrorBoundary.tsx       # Error boundary wrapper
│   │   └── LoadingAnimation.tsx    # Loading states
│   ├── hooks/                 # Custom React hooks
│   │   ├── useMQTTSensorData.ts   # MQTT real-time data hook
│   │   ├── useNotifications.ts     # Browser notifications
│   │   ├── useCurrentUserProfile.ts # User profile data
│   │   └── use-toast.ts           # Toast notifications
│   ├── lib/
│   │   ├── supabase.ts       # Supabase client & DB operations
│   │   └── utils.ts          # Utility functions
│   ├── pages/                # Page components
│   │   ├── Dashboard.tsx     # Main monitoring interface
│   │   ├── Login.tsx         # Login page
│   │   ├── Signup.tsx        # User registration
│   │   ├── Profile.tsx       # User profile management
│   │   ├── Admin.tsx         # Admin panel
│   │   ├── DeviceRegistration.tsx  # Device onboarding
│   │   ├── SchedulePage.tsx        # Schedule management
│   │   ├── ForgotPassword.tsx
│   │   ├── ResetPassword.tsx
│   │   └── NotFound.tsx
│   ├── types/
│   │   └── device.ts         # TypeScript type definitions
│   ├── App.tsx               # Main app component with routing
│   ├── main.tsx              # Application entry point
│   └── index.css             # Global styles & Tailwind imports
├── Dockerfile                # Multi-stage Docker build
├── docker-compose.yml        # Docker Compose configuration
├── start.sh                  # Container startup script
├── nginx.conf                # Nginx web server configuration
├── vite.config.ts           # Vite build configuration
├── tailwind.config.ts       # Tailwind CSS configuration
├── tsconfig.json            # TypeScript configuration
├── package.json             # Dependencies and scripts
├── railway.json             # Railway platform config
├── index.html               # HTML template with PWA meta tags
└── README.md                # This file
```

---

## Database Schema

### user_profiles

Stores user account information and associated devices.

| Column | Type | Description |
|--------|------|-------------|
| `user_id` | UUID | Primary key, references auth.users(id) |
| `full_name` | TEXT | User's full name |
| `email` | TEXT | User's email (unique) |
| `role` | TEXT | User role: 'admin' or 'user' |
| `device` | TEXT[] | Array of device MAC addresses |
| `city` | TEXT | User's city |
| `state` | TEXT | User's state/province |
| `status` | TEXT | Account status: 'active', 'inactive' |
| `created_at` | TIMESTAMPTZ | Account creation timestamp |
| `updated_at` | TIMESTAMPTZ | Last profile update |

---

### device_management

Stores registered device information.

| Column | Type | Description |
|--------|------|-------------|
| `id` | SERIAL | Primary key |
| `mac` | TEXT | Device MAC address (unique) |
| `device` | TEXT | Device name/identifier |
| `location` | TEXT | Physical location |
| `status` | TEXT | 'online', 'offline', 'pending', 'maintenance' |
| `firmware_version` | TEXT | Device firmware version |
| `installed_at` | TIMESTAMPTZ | Installation timestamp |
| `last_seen` | TIMESTAMPTZ | Last communication timestamp |
| `sensor_count` | INTEGER | Number of sensors |
| `auto_dosing` | BOOLEAN | Auto-dosing enabled flag |
| `ec_target` | DECIMAL(5,2) | Target EC for auto-dosing (mS/cm) |
| `dosing_time` | INTEGER | Dosing duration (seconds) |

---

### sensor_metrics

Stores real-time sensor readings.

| Column | Type | Description |
|--------|------|-------------|
| `id` | SERIAL | Primary key |
| `device` | TEXT | Device identifier |
| `sensor_id` | TEXT | Sensor identifier |
| `ec_val` | DECIMAL(5,2) | EC value (mS/cm) |
| `waterlevel` | DECIMAL(6,2) | Water level (mmH₂O) |
| `watertemp` | DECIMAL(4,1) | Water temperature (°C) |
| `updated_at` | TIMESTAMPTZ | Last update timestamp |

---

### sensor_config

Stores per-device sensor configuration.

| Column | Type | Description |
|--------|------|-------------|
| `id` | SERIAL | Primary key |
| `device` | TEXT | Device identifier |
| `sensor_id` | TEXT | Sensor identifier |
| `min_thres` | DECIMAL(5,2) | Minimum EC threshold (mS/cm) |
| `max_thres` | DECIMAL(5,2) | Maximum EC threshold (mS/cm) |
| `tank_height` | INTEGER | Tank height (mm) for calibration |

Unique constraint: `(device, sensor_id)`

---

### relay_schedules

Stores automated relay schedules.

| Column | Type | Description |
|--------|------|-------------|
| `id` | SERIAL | Primary key |
| `schedule_name` | TEXT | User-defined schedule name |
| `device` | TEXT | Device identifier |
| `relay_id` | TEXT | Relay identifier (e.g., 'relay1') |
| `hour` | INTEGER | Execution hour (0-23) |
| `minute` | INTEGER | Execution minute (0-59) |
| `duration` | INTEGER | Relay activation duration (seconds) |
| `day` | TEXT[] | Days of execution ['mon', 'tue', ...] |
| `status` | TEXT | 'enabled' or 'disabled' |
| `created_at` | TIMESTAMPTZ | Schedule creation timestamp |

---

### history_24h

Stores 24-hour historical sensor data.

| Column | Type | Description |
|--------|------|-------------|
| `id` | SERIAL | Primary key |
| `device` | TEXT | Device identifier |
| `sensor_id` | TEXT | Sensor identifier |
| `value` | JSONB | Sensor values as JSON object |
| `linechart` | JSONB | Chart data points |
| `updated_at` | TIMESTAMPTZ | Data timestamp |

---

### activity_log

Stores user activity and system events.

| Column | Type | Description |
|--------|------|-------------|
| `id` | SERIAL | Primary key |
| `user_id` | UUID | User who performed action |
| `device` | TEXT | Affected device |
| `action` | TEXT | Action description |
| `details` | JSONB | Additional action details |
| `timestamp` | TIMESTAMPTZ | Event timestamp |

---

## MQTT Topics & Messages

### Subscribe Topics

#### Sensor Data

```
am100/{deviceSuffix}/data
```

**Device Suffix Calculation**: Last 6 alphanumeric characters of device name

**Example**: Device name `AM100-FARM-ABC123` → suffix = `ABC123`

**Message Format (JSON)**:

```json
{
  "ec": 2.45,
  "waterLevel": 850,
  "temperature": 24.5,
  "timestamp": 1672531200
}
```

**Fields**:
- `ec`: Electrical conductivity in mS/cm
- `waterLevel`: Water level in mmH₂O
- `temperature`: Water temperature in °C
- `timestamp`: Unix timestamp

---

### Publish Topics

#### Relay Control Commands

```
dtu/{deviceMAC}/relay
```

**Payload Format**: Plain text

**Commands**:
- `R1ON` - Turn relay 1 ON
- `R1OFF` - Turn relay 1 OFF
- `R2ON` - Turn relay 2 ON
- `R2OFF` - Turn relay 2 OFF
- `R3ON` - Turn relay 3 ON
- `R3OFF` - Turn relay 3 OFF
- `R4ON` - Turn relay 4 ON
- `R4OFF` - Turn relay 4 OFF

**Example**:

```javascript
// Publish to topic: dtu/AA:BB:CC:DD:EE:FF/relay
// Payload: R1ON
```

---

### MQTT Connection Settings

**Development**:
```
Protocol: ws://
Broker: broker.emqx.io
Port: 8083
Path: /mqtt
```

**Production**:
```
Protocol: wss://
Broker: broker.emqx.io
Port: 8084
Path: /mqtt
```

---

## API Reference

### Supabase Database Operations

The application uses Supabase client for all database operations. Key operations include:

#### Device Operations

```typescript
// Get devices for user
const { data: devices } = await supabase
  .from('device_management')
  .select('*')
  .in('mac', userDevices);

// Update device status
await supabase
  .from('device_management')
  .update({ status: 'online', last_seen: new Date() })
  .eq('mac', deviceMAC);
```

#### Sensor Operations

```typescript
// Fetch sensor metrics
const { data: metrics } = await supabase
  .from('sensor_metrics')
  .select('*')
  .eq('device', deviceName)
  .single();

// Update sensor configuration
await supabase
  .from('sensor_config')
  .upsert({
    device: deviceName,
    sensor_id: sensorId,
    min_thres: minThreshold,
    max_thres: maxThreshold
  });
```

#### Schedule Operations

```typescript
// Create schedule
await supabase
  .from('relay_schedules')
  .insert({
    schedule_name: name,
    device: deviceName,
    relay_id: relayId,
    hour: hour,
    minute: minute,
    duration: duration,
    day: selectedDays,
    status: 'enabled'
  });

// Get schedules for device
const { data: schedules } = await supabase
  .from('relay_schedules')
  .select('*')
  .eq('device', deviceName)
  .eq('status', 'enabled');
```

#### User Operations (Admin Only)

```typescript
// Create user
const { data, error } = await supabase.auth.admin.createUser({
  email: email,
  password: password,
  email_confirm: true
});

// Update user profile
await supabase
  .from('user_profiles')
  .update({
    full_name: fullName,
    role: role,
    city: city,
    state: state
  })
  .eq('user_id', userId);
```

---

## Development Guide

### Code Structure

#### Component Organization

- **Pages** (`src/pages/`): Top-level route components
- **Components** (`src/components/`): Reusable UI components
- **Hooks** (`src/hooks/`): Custom React hooks for logic reuse
- **Lib** (`src/lib/`): Utility functions and external service clients
- **Types** (`src/types/`): TypeScript type definitions

#### State Management Patterns

- **Server State**: React Query (`@tanstack/react-query`) for fetching and caching
- **Local State**: React `useState` for component-specific state
- **Global State**: React Context for theme, user session
- **Persistent State**: localStorage for user preferences (relay names, selected device)

#### Styling Approach

- **Tailwind CSS**: Utility-first CSS framework
- **shadcn/ui**: Pre-built accessible components
- **CSS Modules**: Not used, Tailwind only
- **Theme**: next-themes for dark/light mode support

---

### Adding New Features

#### 1. Adding a New Page

1. Create component in `src/pages/NewPage.tsx`
2. Add route in `src/App.tsx`:

```typescript
<Route path="/new-page" element={<NewPage />} />
```

3. Add navigation link in header/sidebar

#### 2. Adding a New Sensor Type

1. Update `sensor_metrics` table schema with new column
2. Update TypeScript types in `src/types/device.ts`
3. Create display component in `src/components/NewSensorCard.tsx`
4. Update MQTT parsing in `useMQTTSensorData.ts` hook
5. Add chart visualization if needed

#### 3. Adding a New Database Table

1. Create table in Supabase SQL Editor
2. Add TypeScript types
3. Create CRUD functions in `src/lib/supabase.ts`
4. Create React Query hooks for data fetching

---

### Testing

Currently, the project does not include automated tests. To add testing:

#### Unit Testing

```bash
npm install --save-dev vitest @testing-library/react @testing-library/jest-dom
```

Add to `package.json`:
```json
"scripts": {
  "test": "vitest",
  "test:ui": "vitest --ui"
}
```

#### E2E Testing

Consider Playwright or Cypress for end-to-end testing.

---

### Code Quality

#### Linting

```bash
npm run lint
```

Uses ESLint with TypeScript and React plugins.

#### Type Checking

TypeScript is configured with relaxed settings. For stricter checking, update `tsconfig.json`:

```json
{
  "compilerOptions": {
    "noImplicitAny": true,
    "strictNullChecks": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true
  }
}
```

---

## Scripts Reference

| Script | Command | Description |
|--------|---------|-------------|
| **dev** | `npm run dev` | Start Vite development server with HMR at `http://localhost:5173` |
| **build** | `npm run build` | Build optimized production bundle to `dist/` directory |
| **build:dev** | `npm run build:dev` | Build in development mode (base path `/` instead of `/am100/`) |
| **lint** | `npm run lint` | Run ESLint on all source files to check code quality |
| **preview** | `npm run preview` | Preview production build locally at `http://localhost:4173/am100` |
| **predeploy** | `npm run predeploy` | Automatically runs before `deploy` to build the project |
| **deploy** | `npm run deploy` | Deploy to GitHub Pages using `gh-pages` package |

---

## Contributing

We welcome contributions to AM100! Here's how you can help:

### How to Contribute

1. **Fork the Repository**
   ```bash
   git clone https://gitlab.redtone.com/iot/iotmonitoring.git
   cd iotmonitoring
   ```

2. **Create a Feature Branch**
   ```bash
   git checkout -b feature/your-feature-name
   ```

3. **Make Your Changes**
   - Follow existing code style
   - Add comments for complex logic
   - Update documentation if needed

4. **Test Your Changes**
   ```bash
   npm run dev
   npm run build
   ```

5. **Commit Your Changes**
   ```bash
   git add .
   git commit -m "Add: your feature description"
   ```

6. **Push to Your Fork**
   ```bash
   git push origin feature/your-feature-name
   ```

7. **Create a Pull Request**
   - Open a PR to the `main` branch
   - Describe your changes and why they're needed
   - Link any related issues

### Code Standards

- Use TypeScript for type safety
- Follow existing component structure
- Use Tailwind CSS for styling
- Keep components small and focused
- Write meaningful commit messages
- Add JSDoc comments for complex functions

### Pull Request Guidelines

- Keep PRs focused on a single feature or fix
- Include screenshots for UI changes
- Update README if adding new features
- Ensure build passes (`npm run build`)
- Test on both desktop and mobile

---

## License

This project is proprietary software developed for REDtone IOT Solutions.

**Copyright © 2024 REDtone Technology Berhad**

All rights reserved. Unauthorized copying, modification, distribution, or use of this software, via any medium, is strictly prohibited without prior written permission from REDtone Technology Berhad.

---

## Support

### Issues & Bug Reports

If you encounter any issues or bugs:

1. Check existing issues in the repository
2. Create a new issue with:
   - Clear description of the problem
   - Steps to reproduce
   - Expected vs actual behavior
   - Screenshots if applicable
   - Environment details (browser, OS, Docker version)

### Contact

- **Technical Support**: IoT Team at REDtone
- **Email**: iot@redtone.com
- **Internal Server**: http://10.80.10.190:6265/am100

### Documentation

- **Supabase Docs**: https://supabase.com/docs
- **Vite Docs**: https://vitejs.dev
- **React Docs**: https://react.dev
- **Tailwind CSS**: https://tailwindcss.com/docs
- **MQTT Protocol**: https://mqtt.org

---

## Acknowledgments

### Technologies & Libraries

- **React Team** - For the amazing React framework
- **Vercel** - For Next.js and Turbopack inspiration
- **Supabase** - For the excellent Backend-as-a-Service platform
- **shadcn** - For the beautiful UI component library
- **Radix UI** - For accessible component primitives
- **Tailwind Labs** - For Tailwind CSS
- **EMQX** - For the public MQTT broker

### Contributors

- **REDtone IoT Development Team**
- Initial development and architecture
- Ongoing maintenance and feature development

---

**Built with ❤️ by REDtone IoT Team**

*Last Updated: December 2024*
