---
layout: home

hero:
  name: "SparkyFitness"
  text: "Self-Hosted Fitness & Nutrition with AI Coaching"
  tagline: "Your fitness data, completely under your control. Track workouts, meals, body measurements, and menstrual cycles with AI nutrition assistance."
  image:
    src: /logo.png
    alt: SparkyFitness Logo
  actions:
    - theme: brand
      text: ⚡ Interactive .env Generator
      link: /install/env-generator
    - theme: alt
      text: 🚀 Quickstart Guide
      link: /install/docker-compose
    - theme: alt
      text: 📖 View Features
      link: /features/

features:
  - icon: 📊
    title: Feature Comparison
    details: See how SparkyFitness compares directly to MyFitnessPal, MacroFactor, Cronometer, and wger.
    link: /features/comparison
    linkText: Compare Features →
  - icon: 🍎
    title: Nutrition & Diary
    details: Log meals, create custom foods, scan barcodes, and analyze macro & micro nutrient trends with zero cloud lock-in.
    link: /features/diary/meals
    linkText: Explore Nutrition Diary →
  - icon: 💪
    title: Exercise & Workouts
    details: Complete exercise database manager, workout plans, and seamless sync with external fitness trackers.
    link: /features/exercises/exercise-search
    linkText: Explore Exercises →
  - icon: 🤖
    title: AI Nutrition Assistant
    details: Multi-provider AI (OpenAI, Anthropic, Google Gemini, local models) with vision logging and intelligent coaching.
    link: /features/ai-assistant
    linkText: Learn About AI Coach →
  - icon: 🧬
    title: AI Coaches
    details: Coaches that watch your food, training and sleep, and send a short message when something is worth saying.
    link: /features/ai-coaches
    linkText: Meet the Coaches →
  - icon: 🌸
    title: Cycle Hub
    details: Comprehensive menstrual cycle tracking, fertility, symptoms, and pregnancy mode.
    link: /features/cycle-hub/
    linkText: Explore Cycle Hub →
  - icon: 👥
    title: Family & Friends Sharing
    details: Real-time diary sharing, permissions, and granular privacy controls between trusted users.
    link: /features/family-friends-sharing
    linkText: View Sharing Features →
  - icon: 🔌
    title: MCP Server (Model Context Protocol)
    details: First-class native MCP tools for Claude Desktop, AI agents, and custom automations.
    link: /features/mcp-server
    linkText: View MCP Tools →
  - icon: 💊
    title: Medications, Labs & Vaccines
    details: Scheduled and as-needed doses with adherence, blood work tracked against its range, and vaccine records with due dates.
    link: /features/medications
    linkText: Open Health Records →
  - icon: 📈
    title: Reports & Insights
    details: Charts, tables and exports for every kind of data you log, plus daily scores, goals, challenges and glucose trends.
    link: /features/reports
    linkText: See Reports →
  - icon: 📱
    title: Mobile & Web Apps
    details: Cross-platform mobile app (iOS/Android) and React 19 web interface with instant synchronization.
    link: /mobile-app/mobile-app
    linkText: Mobile App Setup →
  - icon: ⚙️
    title: Settings & Integrations
    details: Four Settings tabs, one per group, and data providers for Garmin, Polar, Health Connect, Liftosaur, Intervals.icu, Oura, Fitbit and COROS.
    link: /features/settings/external-providers
    linkText: View Integrations →
---

## Overview

Welcome to the comprehensive documentation for **SparkyFitness**, a self-hosted alternative to MyFitnessPal with AI-powered nutrition assistance.

::: info
**Community & Discussions**: If you have questions, need help setting up, or want to contribute, join our [Discord community](https://discord.gg/vcnMT5cPEA) or post in our [GitHub Discussions](https://github.com/CodeWithCJ/SparkyFitness/discussions).
:::

## Documentation Navigation

- **[Installation & Deployment](./install/docker-compose)** - Docker Compose, Coolify, Portainer, Synology NAS, TrueNAS, and Kubernetes guides.
- **[Interactive .env Generator](./install/env-generator)** - Generate production-ready configuration in seconds with client-side cryptography.
- **[Features Overview](./features/)** - Every feature, from the diary and check-in to medications, labs, cycle and AI coaching.
- **[Mobile Application](./mobile-app/mobile-app)** - iOS & Android mobile setup and network proxy configuration.
- **[Developer Guide](./developer/getting-started)** - Database schema, security tiers, testing patterns, and API references.