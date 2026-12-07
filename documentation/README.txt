BETKI BET ETHIOPIA - PROJECT DOCUMENTATION
==========================================

This folder contains installation, configuration, operation, and maintenance
instructions for the BETKI BET ETHIOPIA web application.

DOCUMENTATION INDEX
-------------------
1. INSTALLATION.txt
   - Windows prerequisites
   - PostgreSQL setup
   - Project installation
   - First-time startup

2. CONFIGURATION.txt
   - Environment variable setup
   - Database settings
   - Administrator accounts
   - Optional Redis and media storage

3. RUNNING-THE-SERVER.txt
   - Local and mobile startup
   - Common access URLs
   - Windows batch launchers

4. TROUBLESHOOTING.txt
   - Database, port, firewall, login, and printing problems

5. PROJECT-STRUCTURE.txt
   - Main folders and files
   - Important application areas

QUICK START
-----------
1. Install Node.js and PostgreSQL.
2. Copy .env.example to .env.
3. Set DATABASE_URL and ROOT_ADMIN_CREDENTIALS in .env.
4. Run: npm install
5. Run: npm run init-db
6. Run: npm start
7. Open: http://localhost:3000

For detailed instructions, start with INSTALLATION.txt.
