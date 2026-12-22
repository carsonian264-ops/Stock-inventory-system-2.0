# 📦 Stock Inventory System 2.0

### Smarter Inventory Management. Better Stock Control. Clearer Business Insights.

**Stock Inventory System 2.0** is a full-stack inventory and sales management application designed to help businesses organise stock, monitor sales activity, manage daily operations and maintain reliable inventory records.

Built with a PostgreSQL-backed architecture, a Node.js and Express backend, and a JavaScript-powered frontend, the system moves beyond basic spreadsheet-style stock tracking towards a structured, database-driven inventory management solution.

Whether you're managing a retail operation, tracking products by brand, or monitoring daily stock movement, the goal is simple: make inventory management more organised, reliable and accessible.

---

## 🚀 What Makes It Different?

Traditional inventory tracking can become difficult as businesses grow. Records get scattered, daily calculations become repetitive, and keeping historical information organised becomes increasingly important.

Stock Inventory System 2.0 brings essential inventory operations together in one application.

- **Structured inventory management:** Keep track of stock quantities, sales and remaining inventory.
- **Reliable data storage:** Use PostgreSQL rather than relying solely on browser-based storage.
- **Account management:** Register, authenticate and manage access to the application.
- **Workspace organisation:** Support workspace and team membership management.
- **Historical records:** Preserve sales history and daily inventory archives.
- **Data portability:** Back up and restore important inventory information.

## ✨ Core Features

### 📦 1. Inventory Management

Manage inventory through an organised ledger designed around daily stock operations.

- Track products by brand.
- Record opening stock and newly received stock.
- Monitor total available stock.
- Record sales quantities.
- Calculate closing stock automatically.
- Track product prices and sales totals.
- Monitor stock availability.
- Search inventory records.

### 📊 2. Sales Tracking & Reports

Keep a historical record of business activity.

- Record sales history.
- Associate historical records with business dates.
- Review sales trends over time.
- Access daily inventory archives.
- Organise historical business information.

### 📅 3. Daily Stock Management

The daily closing process helps maintain continuity between business days.

- Close the current business day.
- Archive the day's inventory records.
- Carry closing quantities forward into the next day's opening stock.
- Reset daily stock and sales fields where appropriate.
- Preserve historical records for later review.

### 🔐 4. Authentication & Workspace Management

The application includes a backend-driven account and workspace architecture.

- User registration and authentication.
- Database-backed session management.
- Workspace management.
- Team membership management.
- Workspace-specific inventory operations.

### 💾 5. Backup & Restore

Protect important business records with dedicated backup functionality.

- Download inventory backups.
- Restore previously saved backups.
- Preserve inventory records and fixed configuration.
- Include sales history and daily archives in complete backups.
- Validate backup data before restoration.

### 🛠️ 6. Additional Productivity Features

- Purchase order preparation.
- CSV data exports.
- Print-friendly inventory records.
- Dark mode.
- Inventory search.
- Sales reporting.

---

## 🧰 Technology Stack

The project uses a modern web development stack.

| Component | Technology |
|---|---|
| Frontend | HTML5 |
| Styling | CSS3 |
| Frontend logic | JavaScript |
| Backend runtime | Node.js |
| Backend framework | Express.js |
| Database | PostgreSQL |
| Database communication | Node.js PostgreSQL integration |
| Authentication | Backend-managed authentication and sessions |
| Version control | Git & GitHub |

---

## 🏗️ System Architecture

The application follows a client-server architecture.

```mermaid
flowchart TD
    A["User / Web Browser"] --> B["Frontend"]
    B --> C["JavaScript API Requests"]
    C --> D["Node.js + Express Backend"]
    D --> E["Authentication & Sessions"]
    D --> F["Inventory Routes"]
    D --> G["Workspace & Team Routes"]
    D --> H["Sales & Archive Operations"]
    E --> I[("PostgreSQL Database")]
    F --> I
    G --> I
    H --> I
```

### Architecture Overview

**Frontend:** Provides the user interface and communicates with backend endpoints.

**Backend:** Handles application logic, authentication, inventory operations, workspace management and data validation.

**Database:** PostgreSQL stores application data, including user accounts, inventory information, sales history and workspace-related records.

This separation makes the application easier to maintain and provides a foundation for future expansion.

---

## 📂 Project Structure

```text
Stock-inventory-system-2.0/
│
├── backend/
│   ├── database/
│   │   ├── migrations/
│   │   └── schema.sql
│   │
│   ├── middleware/
│   ├── routes/
│   │
│   ├── db.js
│   ├── server.js
│   └── package.json
│
├── js/
│   ├── inventory.js
│   ├── login.js
│   └── storage.js
│
├── index.html
├── style.css
├── .gitignore
└── README.md
```

---

## ⚙️ Getting Started

### Prerequisites

Before running the application, make sure you have:

- Node.js and npm.
- PostgreSQL.
- Git.
- A code editor such as Visual Studio Code or VSCodium.

### 1. Clone the repository

```bash
git clone https://github.com/carsonian264-ops/Stock-inventory-system-2.0.git
```

### 2. Navigate into the project

```bash
cd Stock-inventory-system-2.0
```

### 3. Install backend dependencies

```bash
cd backend
npm install
```

### 4. Configure PostgreSQL

Create a PostgreSQL database and configure the backend's database connection and required authentication/session environment variables.

Use the project's database configuration as the reference for the required environment variable names.

Make sure your local `.env` file is never committed to GitHub.

### 5. Initialise the database

Set up the database using the schema and migration files provided in:

```text
backend/database/
```

For an existing database, follow the migration history rather than applying an already-applied migration again.

### 6. Start the backend

From the `backend` directory:

```bash
node server.js
```

The local application is configured to use port `3000`.

Open:

```text
http://localhost:3000
```

*Note: Database credentials, environment variables and database initialisation must be configured before the application can run successfully.*

---

## 🔒 Security & Data Reliability

Data integrity and reliable application behaviour are important parts of this project.

The application includes:

- Backend-managed authentication.
- Database-backed user sessions.
- Workspace-aware request handling.
- Server-side inventory operations.
- Backup validation and restore safeguards.
- Protection against editing data when required database information fails to load.
- Environment-based configuration for sensitive credentials.

Production deployment and additional security verification remain part of the project's launch preparation.

---

## 🗺️ Development Roadmap

Stock Inventory System 2.0 is being developed incrementally.

| Development area | Progress |
|---|---|
| Frontend inventory interface | Completed |
| PostgreSQL integration | Completed |
| Backend API development | Completed |
| Authentication and sessions | Implemented |
| Workspace and team management | Implemented |
| Sales history and daily archives | Implemented |
| Backup and restore | Implemented |
| UX improvements and reliability | Completed |
| Production hosting and deployment | Planned |
| Production security verification | Planned |
| Live application testing | Planned |

---

## 🎯 Project Vision

The long-term vision is to develop Stock Inventory System 2.0 into a dependable inventory management platform that makes daily business operations easier to manage.

Future development can focus on expanding reporting capabilities, improving team workflows, strengthening production infrastructure and making the platform accessible to businesses through a reliable hosted application.

---

## 🤝 Contributions & Feedback

Suggestions, bug reports and constructive feedback are welcome.

If you're interested in contributing, improving the application or exploring potential collaboration, feel free to get in touch through GitHub.

---

## 👨‍💻 Developer

**Developed by:** [carsonian264-ops](https://github.com/carsonian264-ops)

**Repository:** [Stock Inventory System 2.0](https://github.com/carsonian264-ops/Stock-inventory-system-2.0)

---

*Built with JavaScript, Node.js, Express and PostgreSQL. Designed to make inventory management more organised, reliable and scalable.*
