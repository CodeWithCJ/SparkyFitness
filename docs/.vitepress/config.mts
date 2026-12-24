import { defineConfig } from "vitepress";

export default defineConfig({
  title: "SparkyFitness",
  description:
    "Self-hosted fitness tracking & nutrition platform with AI coaching",
  base: "/SparkyFitness/",
  srcDir: "./src",
  cleanUrls: true,
  lastUpdated: true,
  ignoreDeadLinks: [/^https?:\/\/localhost/],

  vite: {
    build: {
      target: "esnext",
    },
    esbuild: {
      target: "esnext",
    },
    optimizeDeps: {
      esbuildOptions: {
        target: "esnext",
      },
    },
  },

  head: [
    ["link", { rel: "icon", href: "/SparkyFitness/favicon.ico" }],
    ["meta", { name: "theme-color", content: "#3b82f6" }],
  ],

  themeConfig: {
    logo: "/logo.png",
    siteTitle: "SparkyFitness",

    search: {
      provider: "local",
      options: {
        detailedView: true,
      },
    },

    nav: [
      { text: "Home", link: "/" },
      {
        text: "Install",
        items: [
          { text: "Quick start", link: "/install/quick-start" },
          {
            text: "Interactive .env Generator",
            link: "/install/env-generator",
          },
          {
            text: "Docker Compose (Quickstart)",
            link: "/install/docker-compose",
          },
          { text: "Cloud (Managed Hosting)", link: "/install/cloud" },
          { text: "Portainer", link: "/install/portainer" },
          { text: "Synology NAS", link: "/install/synology" },
          { text: "Proxmox", link: "/install/proxmox" },
          { text: "Kubernetes / Helm", link: "/install/kubernetes" },
          { text: "Build from Source", link: "/install/build-from-source" },
          {
            text: "Environment Variables",
            link: "/install/environment-variables",
          },
          { text: "External Database", link: "/install/external-database" },
          { text: "Multiple Instances", link: "/install/multiple-instances" },
          { text: "Postgres Upgrade", link: "/install/postgres-upgrade" },
          { text: "NixOS", link: "/install/nixos" },
          { text: "Coolify", link: "/install/coolify" },
          { text: "TrueNAS", link: "/install/truenas" },
          { text: "Umbrel", link: "/install/umbrel" },
        ],
      },
      {
        text: "Features",
        items: [
          { text: "All Features", link: "/features/" },
          { text: "Diary", link: "/features/diary/" },
          { text: "Check-In", link: "/features/check-in" },
          { text: "Foods", link: "/features/food/food-search" },
          { text: "Exercises", link: "/features/exercises/exercise-search" },
          { text: "Goals", link: "/features/goals" },
          { text: "Reports", link: "/features/reports" },
          { text: "Cycle Hub", link: "/features/cycle-hub/" },
          { text: "Medications", link: "/features/medications" },
          { text: "Lab Results", link: "/features/lab-results" },
          { text: "Immunizations", link: "/features/immunizations" },
          { text: "Challenges", link: "/features/challenges" },
          { text: "AI Nutrition Assistant", link: "/features/ai-assistant" },
          { text: "AI Coaches", link: "/features/ai-coaches" },
          { text: "Daily Scores", link: "/features/daily-scores" },
          {
            text: "Night Details (Garmin)",
            link: "/features/sleep-night-details",
          },
          {
            text: "Holidays & Year in Review",
            link: "/features/holidays-and-year-in-review",
          },
          {
            text: "Family & Friends Sharing",
            link: "/features/family-friends-sharing",
          },
          { text: "MCP Server", link: "/features/mcp-server" },
          { text: "Home Assistant", link: "/features/home-assistant" },
          { text: "Settings", link: "/features/user-settings" },
          {
            text: "External Data Providers",
            link: "/features/settings/external-providers",
          },
          { text: "Admin", link: "/features/settings/admin" },
          { text: "Feature Comparison", link: "/features/comparison" },
        ],
      },
      { text: "Mobile App", link: "/mobile-app/mobile-app" },
      {
        text: "Developer",
        items: [
          { text: "Getting Started", link: "/developer/getting-started" },
          { text: "Architecture", link: "/developer/architecture" },
          { text: "Database Schema & Reference", link: "/developer/database" },
          {
            text: "Database Security Tiers",
            link: "/developer/database-security-tiers",
          },
          { text: "API Reference", link: "/developer/api-reference" },
          { text: "Testing Guide", link: "/developer/testing" },
          { text: "Contributing", link: "/developer/contributing" },
          { text: "MCP Developer Tools", link: "/developer/mcp/dev" },
        ],
      },
      { text: "FAQ", link: "/faq" },
    ],

    sidebar: {
      "/install/": [
        {
          text: "Installation & Setup",
          collapsed: true,
          items: [
            { text: "Quick start", link: "/install/quick-start" },
            {
              text: "⚡ Interactive .env Generator",
              link: "/install/env-generator",
            },
            {
              text: "Docker Compose (Recommended)",
              link: "/install/docker-compose",
            },
            { text: "Cloud (Managed Hosting)", link: "/install/cloud" },
            { text: "Portainer", link: "/install/portainer" },
            { text: "Synology NAS", link: "/install/synology" },
            { text: "Proxmox", link: "/install/proxmox" },
            { text: "Kubernetes / Helm", link: "/install/kubernetes" },
            { text: "Build from Source", link: "/install/build-from-source" },
            {
              text: "Environment Variables Reference",
              link: "/install/environment-variables",
            },
            {
              text: "External Database Setup",
              link: "/install/external-database",
            },
            {
              text: "Running Multiple Instances",
              link: "/install/multiple-instances",
            },
            {
              text: "PostgreSQL Major Upgrade",
              link: "/install/postgres-upgrade",
            },
            { text: "NixOS", link: "/install/nixos" },
            { text: "Coolify", link: "/install/coolify" },
            { text: "TrueNAS", link: "/install/truenas" },
            { text: "Umbrel", link: "/install/umbrel" },
          ],
        },
      ],
      "/features/": [
        {
          text: "Features Overview",
          collapsed: true,
          items: [
            { text: "Feature Comparison", link: "/features/comparison" },
            { text: "Getting Started", link: "/features/getting-started" },
            { text: "Troubleshooting", link: "/features/troubleshooting" },
            { text: "Features Index", link: "/features/" },
          ],
        },
        {
          text: "Daily Diary",
          collapsed: true,
          items: [
            { text: "Diary Overview", link: "/features/diary/" },
            {
              text: "Daily Calorie Goal",
              link: "/features/diary/daily-calorie-goal",
            },
            {
              text: "Nutrition Summary",
              link: "/features/diary/nutrition-summary",
            },
            { text: "Water Intake", link: "/features/diary/water-intake" },
            { text: "Caffeine", link: "/features/diary/caffeine" },
            {
              text: "Estimated Blood Alcohol",
              link: "/features/diary/blood-alcohol",
            },
            { text: "Meals & Logging", link: "/features/diary/meals" },
            { text: "Adding Food", link: "/features/diary/adding-food" },
            { text: "Exercise Diary", link: "/features/diary/exercise" },
            { text: "Weight", link: "/features/diary/weight" },
            { text: "Daily Scores", link: "/features/daily-scores" },
            {
              text: "Night Details (Garmin)",
              link: "/features/sleep-night-details",
            },
            {
              text: "Wearable Health Summary",
              link: "/features/diary/wearable-summary",
            },
          ],
        },
        {
          text: "Check-In",
          collapsed: true,
          items: [
            { text: "Overview", link: "/features/check-in" },
            { text: "Measurements", link: "/features/measurements" },
            { text: "Glucose / CGM", link: "/features/cgm" },
            { text: "VO2 Max", link: "/features/vo2-max" },
            { text: "Fasting & Mood", link: "/features/check-in/fasting-mood" },
            { text: "Mindfulness", link: "/features/check-in/mindfulness" },
            { text: "Oral Care", link: "/features/oral-care" },
            { text: "Routines", link: "/features/routines" },
            {
              text: "Blood Pressure",
              link: "/features/check-in/blood-pressure",
            },
            { text: "Sleep", link: "/features/check-in/sleep" },
            { text: "Progress Photos", link: "/features/check-in/photos" },
            { text: "Symptoms", link: "/features/symptom-tracking" },
          ],
        },
        {
          text: "Food & Nutrition",
          collapsed: true,
          items: [
            {
              text: "Food Database Manager",
              link: "/features/food/food-database-manager",
            },
            {
              text: "Sync from Source",
              link: "/features/food/sync-from-source",
            },
            { text: "Food Search", link: "/features/food/food-search" },
            {
              text: "Food from Online Sources",
              link: "/features/food/import-from-online",
            },
            {
              text: "Custom Food Form",
              link: "/features/food/custom-food-form",
            },
            { text: "Health Score", link: "/features/food/health-score" },
            { text: "Meals", link: "/features/food/meals" },
            { text: "Meal Plans", link: "/features/food/meal-plans" },
          ],
        },
        {
          text: "Exercises & Workouts",
          collapsed: true,
          items: [
            {
              text: "Exercise Database Manager",
              link: "/features/exercises/exercise-database-manager",
            },
            {
              text: "Exercise Search",
              link: "/features/exercises/exercise-search",
            },
            {
              text: "Interval & WOD Workouts",
              link: "/features/exercises/interval-wod-workouts",
            },
            {
              text: "Guided Workouts",
              link: "/features/exercises/guided-workouts",
            },
            {
              text: "Offline Use",
              link: "/features/exercises/offline-workouts",
            },
            {
              text: "GPS Activity Recording",
              link: "/features/exercises/gps-activity-recording",
            },
            {
              text: "Treadmill Runs",
              link: "/features/exercises/treadmill-runs",
            },
            {
              text: "Sending Workouts to Health Apps",
              link: "/features/exercises/workouts-to-health",
            },
            {
              text: "Training Programs",
              link: "/features/exercises/training-programs",
            },
            {
              text: "Workout Programs",
              link: "/features/exercises/workout-programs",
            },
            {
              text: "Running Trends",
              link: "/features/exercises/running-trends",
            },
            {
              text: "Mobility Statistics",
              link: "/features/exercises/mobility-statistics",
            },
            {
              text: "Fitness Tests",
              link: "/features/exercises/fitness-tests",
            },
            {
              text: "Zone 2 Base Program",
              link: "/features/exercises/zone-2-program",
            },
            {
              text: "Zone 2 Research Notes",
              link: "/features/exercises/zone-2-research",
            },
            {
              text: "Heart Rate Zones",
              link: "/features/exercises/heart-rate-zones",
            },
            {
              text: "Shoe Inventory",
              link: "/features/exercises/shoe-inventory",
            },
            {
              text: "Bike Inventory",
              link: "/features/exercises/bike-inventory",
            },
            { text: "Gym Machines", link: "/features/exercises/gym-machines" },
            {
              text: "Plate Calculator",
              link: "/features/exercises/plate-calculator",
            },
            { text: "Fueling Plan", link: "/features/exercises/fueling-plan" },
            {
              text: "Switching Units in a Workout",
              link: "/features/exercises/switching-units-in-a-workout",
            },
            {
              text: "Route Generation",
              link: "/features/exercises/route-generation",
            },
            {
              text: "Following a Route on Apple Watch",
              link: "/features/exercises/route-following-on-watch",
            },
            {
              text: "Progression & Per-Set Ramp",
              link: "/features/exercises/progression-and-per-set-ramp",
            },
            {
              text: "Bodyweight Exercises",
              link: "/features/exercises/bodyweight-exercises",
            },
            {
              text: "Workout Effort",
              link: "/features/exercises/workout-effort",
            },
            {
              text: "Headphone Heart Rate",
              link: "/features/exercises/headphone-heart-rate",
            },
            {
              text: "Notes on Synced Workouts",
              link: "/features/exercises/synced-workout-notes",
            },
            {
              text: "Adaptive Coaching",
              link: "/features/exercises/adaptive-coaching",
            },
            {
              text: "Training Consistency",
              link: "/features/exercises/training-consistency",
            },
            {
              text: "Weekly Muscle Volume & Deload",
              link: "/features/exercises/weekly-muscle-volume",
            },
            { text: "Warm-Up Sets", link: "/features/exercises/warm-up-sets" },
            {
              text: "Dumbbell and One-Sided Volume",
              link: "/features/exercises/dumbbell-and-unilateral-volume",
            },
          ],
        },
        {
          text: "Cycle Hub",
          collapsed: true,
          items: [
            { text: "Overview", link: "/features/cycle-hub/" },
            {
              text: "Trying to Conceive",
              link: "/features/cycle-hub/trying-to-conceive",
            },
            { text: "Pregnancy Mode", link: "/features/cycle-hub/pregnancy" },
            { text: "Insights", link: "/features/cycle-hub/insights" },
            {
              text: "Modes Comparison",
              link: "/features/cycle-hub/modes-comparison",
            },
          ],
        },
        {
          text: "Medications, Labs & Vaccines",
          collapsed: true,
          items: [
            {
              text: "Medications & Supplements",
              link: "/features/medications",
            },
            { text: "Lab Results", link: "/features/lab-results" },
            { text: "Immunizations", link: "/features/immunizations" },
          ],
        },
        {
          text: "Goals & Targets",
          collapsed: true,
          items: [
            { text: "Goals", link: "/features/goals" },
            { text: "Goal Presets", link: "/features/goals#goal-presets" },
            {
              text: "Weekly Goal Plans",
              link: "/features/goals#weekly-goal-plans",
            },
            {
              text: "Daily Calorie Goal",
              link: "/features/diary/daily-calorie-goal",
            },
            {
              text: "Calculation Settings",
              link: "/features/settings/calculation-settings",
            },
            {
              text: "Nutrient Goal Direction",
              link: "/features/settings/nutrient-goal-direction",
            },
          ],
        },
        {
          text: "Reports",
          collapsed: true,
          items: [{ text: "Reports", link: "/features/reports" }],
        },
        {
          text: "Challenges",
          collapsed: true,
          items: [{ text: "Challenges", link: "/features/challenges" }],
        },
        {
          text: "Sharing & Data",
          collapsed: true,
          items: [
            {
              text: "Family & Friends Sharing",
              link: "/features/family-friends-sharing",
            },
            { text: "Sharing", link: "/features/sharing" },
            { text: "Importing your data", link: "/features/data-import" },
            { text: "Searching", link: "/features/searching" },
            { text: "NFC Tags", link: "/features/nfc-tags" },
          ],
        },
        {
          text: "AI & Automation",
          collapsed: true,
          items: [
            { text: "AI Nutrition Assistant", link: "/features/ai-assistant" },
            { text: "AI Coaches", link: "/features/ai-coaches" },
            { text: "MCP Server", link: "/features/mcp-server" },
            { text: "Home Assistant", link: "/features/home-assistant" },
          ],
        },
        {
          text: "Settings",
          collapsed: true,
          items: [
            { text: "Settings Overview", link: "/features/user-settings" },
            {
              text: "Profile Information",
              link: "/features/settings/profile-information",
            },
            { text: "Preferences", link: "/features/settings/preferences" },
            {
              text: "Features and Tabs",
              link: "/features/settings/features-and-tabs",
            },
            { text: "Family Access", link: "/features/settings/family-access" },
            {
              text: "Account Security",
              link: "/features/settings/login-management",
            },
            {
              text: "Data Management",
              link: "/features/settings/data-management",
            },
            {
              text: "Allergen Preferences",
              link: "/features/settings/allergen-preferences",
            },
            {
              text: "Custom Nutrients",
              link: "/features/settings/custom-nutrients",
            },
            {
              text: "Nutrient Display",
              link: "/features/settings/nutrient-display-settings",
            },
            {
              text: "Nutrient Goal Direction",
              link: "/features/settings/nutrient-goal-direction",
            },
            { text: "Custom Meals", link: "/features/settings/custom-meals" },
            {
              text: "Calculation Settings",
              link: "/features/settings/calculation-settings",
            },
            {
              text: "Water Tracking",
              link: "/features/settings/water-tracking",
            },
            { text: "Fasting", link: "/features/settings/fasting" },
            {
              text: "Cycle & Pregnancy",
              link: "/features/settings/cycle-pregnancy",
            },
            { text: "Coaches", link: "/features/settings/coaches" },
            {
              text: "Custom Categories",
              link: "/features/settings/custom-categories",
            },
          ],
        },
        {
          text: "External Data Providers",
          collapsed: true,
          items: [
            {
              text: "External Providers",
              link: "/features/settings/external-providers",
            },
            {
              text: "Google Health Connect",
              link: "/features/settings/google-health",
            },
            { text: "Polar", link: "/features/settings/polar" },
            { text: "Huawei Health", link: "/features/settings/huawei-health" },
            { text: "COROS", link: "/features/settings/coros" },
            {
              text: "Garmin weight",
              link: "/features/settings/garmin-weight-push",
            },
            {
              text: "Garmin water",
              link: "/features/settings/garmin-water-push",
            },
            {
              text: "ZeppBridge (Amazfit / Zepp)",
              link: "/features/settings/zeppbridge",
            },
            { text: "Intervals.icu", link: "/features/settings/intervals" },
            { text: "Liftosaur", link: "/features/settings/liftosaur" },
            { text: "Hevy", link: "/features/settings/hevy" },
            {
              text: "Canadian Nutrient File",
              link: "/features/settings/canadian-nutrient-file",
            },
            {
              text: "Swedish Food Agency",
              link: "/features/settings/livsmedelsverket",
            },
            {
              text: "German Nutrient Database (BLS)",
              link: "/features/settings/bls",
            },
            { text: "CookTool", link: "/features/settings/cooktool" },
            { text: "NutrientGraph", link: "/features/settings/nutrientgraph" },
            { text: "Food Info", link: "/features/settings/food-info" },
          ],
        },
        {
          text: "Developer Tools",
          collapsed: true,
          items: [
            { text: "AI Service", link: "/features/settings/ai-service" },
            { text: "API Key Management", link: "/features/settings/api-keys" },
            {
              text: "Connected MCP Applications",
              link: "/features/settings/oauth-clients",
            },
            {
              text: "Developer Resources",
              link: "/features/settings/developer-resources",
            },
          ],
        },
        {
          text: "Admin",
          collapsed: true,
          items: [
            { text: "Admin Settings", link: "/features/settings/admin" },
            {
              text: "Login and Sign-In",
              link: "/features/settings/admin/login",
            },
            { text: "OIDC Providers", link: "/features/settings/admin/oidc" },
            {
              text: "Global AI Service",
              link: "/features/settings/admin/global-ai",
            },
            {
              text: "Global Data Providers",
              link: "/features/settings/admin/data-providers",
            },
            { text: "Challenges", link: "/features/settings/admin/challenges" },
            { text: "Backups", link: "/features/settings/admin/backups" },
            { text: "User Management", link: "/features/settings/admin/users" },
          ],
        },
      ],
      "/administration/": [
        {
          text: "Administration",
          collapsed: true,
          items: [
            {
              text: "OAuth Authentication",
              link: "/administration/oauth-authentication",
            },
            {
              text: "Reverse Proxy Setup",
              link: "/administration/reverse-proxy",
            },
            {
              text: "Manual Backup & Restore",
              link: "/administration/manual_backup_restore",
            },
            {
              text: "Homepage Widget",
              link: "/administration/homepage-widget",
            },
            {
              text: "Release Check and Announcements",
              link: "/administration/release-check",
            },
          ],
        },
      ],
      "/mobile-app/": [
        {
          text: "Mobile Application",
          collapsed: true,
          items: [
            { text: "Mobile App Guide", link: "/mobile-app/mobile-app" },
            {
              text: "Writing to Apple Health and Health Connect",
              link: "/mobile-app/health-writeback",
            },
            {
              text: "Watch Apps (Apple Watch & Wear OS)",
              link: "/mobile-app/watch-apps",
            },
            {
              text: "Fasting and Medication Widgets",
              link: "/mobile-app/widgets",
            },
            { text: "Proxy Setup", link: "/mobile-app/proxy-setup" },
            {
              text: "Client Certificates (mTLS)",
              link: "/mobile-app/client-certificates",
            },
            { text: "Troubleshooting", link: "/mobile-app/troubleshooting" },
          ],
        },
      ],
      "/developer/": [
        {
          text: "Developer Guide",
          collapsed: true,
          items: [
            { text: "Getting Started", link: "/developer/getting-started" },
            { text: "Architecture Overview", link: "/developer/architecture" },
            {
              text: "Contributing Guidelines",
              link: "/developer/contributing",
            },
            { text: "Database Schema & Tables", link: "/developer/database" },
            { text: "API Reference", link: "/developer/api-reference" },
            { text: "Troubleshooting", link: "/developer/troubleshooting" },
            { text: "Testing Guide", link: "/developer/testing" },
            { text: "Translations Guide", link: "/developer/translations" },
            {
              text: "Database Security Tiers",
              link: "/developer/database-security-tiers",
            },
            {
              text: "Food Provider Images",
              link: "/developer/food-provider-images",
            },
            {
              text: "Adding a Food Provider",
              link: "/developer/adding-a-food-provider",
            },
            {
              text: "Maintainer Image Tools",
              link: "/developer/maintainer-image-tools",
            },
          ],
        },
        {
          text: "Advanced Architecture",
          collapsed: true,
          items: [
            {
              text: "AI Command Patterns",
              link: "/developer/advanced/ai-command-patterns",
            },
            {
              text: "Chatbot Workflow",
              link: "/developer/advanced/chatbot-workflow",
            },
            {
              text: "Rate Limiting",
              link: "/developer/advanced/rate-limiting",
            },
            {
              text: "Translations Architecture",
              link: "/developer/advanced/translations",
            },
            {
              text: "Wger Integration Plan",
              link: "/developer/advanced/wger-integration-plan",
            },
          ],
        },
        {
          text: "MCP Tools",
          collapsed: true,
          items: [
            { text: "Dev MCP", link: "/developer/mcp/dev" },
            { text: "Food MCP", link: "/developer/mcp/food" },
            { text: "Exercise MCP", link: "/developer/mcp/exercise" },
            { text: "Check-in MCP", link: "/developer/mcp/checkin" },
            { text: "Coach MCP", link: "/developer/mcp/coach" },
            { text: "Compare MCP", link: "/developer/mcp/compare" },
            { text: "Engagement MCP", link: "/developer/mcp/engagement" },
            { text: "Vision MCP", link: "/developer/mcp/vision" },
          ],
        },
      ],
    },

    socialLinks: [
      { icon: "github", link: "https://github.com/CodeWithCJ/SparkyFitness" },
      { icon: "discord", link: "https://discord.gg/vcnMT5cPEA" },
    ],

    footer: {
      message: "Released under the GPL-3.0 License.",
      copyright: "Copyright © SparkyFitness Contributors",
    },
  },
});
