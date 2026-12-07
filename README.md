# Lucid Dream · web beta

A private journal and social dream app. The signed-out welcome page includes the original interactive Dream Mosaic. Members can follow dreamers, explore recurring themes, message each other, post with or without art, and manage their Dream Dust. AI readings offer playful symbolism in the language of the entry. Dream Twin matching, research with wearables and native mobile apps are planned.

## Run the web beta

The private release ZIP contains a prebuilt site and an invitation-hash file matching the existing ten demo accounts. Install Node.js 24 or newer, extract the ZIP and run these commands from the Lucid-Dream-Web-Beta folder.

~~~sh
cp .env.example .env
REGISTRATION_OPEN=true npm start
~~~

Open http://127.0.0.1:3001. Each fictional member has a unique temporary password in the owner's separate credential sheet. First login requires changing it. Existing members keep their current password. New members choose an email, unique username and password. This beta does not verify mailbox ownership. SQLite is built into the backend. No database API key or separate database purchase is required. The server stores salted scrypt password hashes. A single process uses one durable data volume. Direct messages and private entries are access controlled in the application and readable by the server operator.

When starting a fresh **Git checkout**, generate your own invitation manifest and credentials before npm start. If you are updating the existing installation, keep its manifest.

~~~sh
node scripts/seed-beta.mjs --generate seed/beta-invitations.json ../Lucid-Beta-Accounts.csv
~~~

## Update the existing DigitalOcean beta

The steps below use the existing beta configuration and the Compose project name dreamspace-beta. The app runs from a new release directory. Keep the existing /root/Dreamspace-Beta directory and its .env. The deployment reuses the SQLite, image, and Caddy volumes.

From **Terminal on the Mac**, after downloading the ZIP to Downloads:

~~~sh
BETA_HOST=YOUR_DROPLET_IPV4
scp -i ~/.ssh/dreamspace_ed25519 ~/Downloads/Lucid-Dream-Web-Beta.zip "root@$BETA_HOST:/root/"
ssh -i ~/.ssh/dreamspace_ed25519 "root@$BETA_HOST"
~~~

In the **Droplet SSH session**, take a consistent backup of the current data (there will be a brief pause while copying it).

~~~sh
cd /root/Dreamspace-Beta
backup="/root/dreamspace-backups/$(date -u +%Y%m%d-%H%M%S)"
mkdir -m 700 -p "$backup"
docker compose stop app
docker compose cp app:/data/. "$backup/"
docker compose start app
~~~

Unpack this release into a new folder and activate it.

~~~sh
release_dir=$(mktemp -d /root/lucid-web-XXXXXX)
unzip -q /root/Lucid-Dream-Web-Beta.zip -d "$release_dir"
cd "$release_dir/Lucid-Dream-Web-Beta"
bash scripts/activate-beta.sh
~~~

Check the health output and sign in at the HTTPS hostname configured in BETA_DOMAIN. For a two-person check, open Explore, follow a test member, view their post in Following and send them a message. Check Wallet, save a private text-only entry, and opt into AI only for an entry you want processed. Keep the extracted release on the Droplet while it is in use. To restart a release after modifying the shared .env, run its activation script again. The SQLite database and generated images are under /data in Docker. The volume and regular off-server backups hold the private user data. Never commit them to GitHub.

## AI and Dream Dust

Each member receives three credits per UTC calendar day, including inactive members. The backend catches up missed days after downtime. Journaling, reading a post and displaying an existing illustration are free. A successful reading uses one credit. A separate successful image uses one credit. The test pack simulates buying 30 credits once per account per day. Wallet balances roll over. Test credits have no cash redemption or exchange listing.

For live AI, set the backend's OPENAI_API_KEY in /root/Dreamspace-Beta/.env on the Droplet and rerun the activation script. The server defaults to gpt-5.4-mini and gpt-image-2.6-flare. If the earlier .env explicitly set model overrides, clear them to use these defaults. Users can journal, message and try the wallet before AI is enabled. A paid provider request sends the chosen dream to OpenAI. The reading and art actions ask for permission. Keep keys server-side.

Default deployment caps are 100 reading attempts and 20 image attempts site-wide per UTC day, with six total attempts per member. Set AI_DAILY_READING_LIMIT, AI_DAILY_ART_LIMIT and AI_DAILY_MEMBER_LIMIT in the shared .env to change these. Failed provider attempts count against operational limits. Credits held for unsuccessful calls are released. Reopening a completed result does not call the provider again. With the example usage of $0.001275 per reading and $0.02522 per image, 100 readings plus 20 images is about $0.63. Token counts vary, so these request-count limits are not a hard dollar cap.

The ledger begins with one million issued credits: 700,000 in the board reserve and 300,000 in the public reserve. Issuing three new credits to a user also issues seven to the board. Rank 4 begins at 1/5,000 of all-time issuance, rank 5 at 1/500 and rank 6 at 1/100. Spending decreases the holder's balance and can lower their rank. Rank 2 recognizes a recent post, rank 3 a test purchase and rank 7 is appointed. Reward calculations use opening balances and supply once per UTC day. The public base growth rate is 3 times the opening member count divided by the opening issued supply. Ranks 4, 5 and 6 receive one-third, two-thirds and all of that rate respectively. Bonuses use the public reserve, replenished in matched 7-board/3-public lots when necessary. Fractional rewards carry forward. Total issuance includes both reserves and previously redeemed credits. Stored credits and rewards can be redeemed later, so spending can exceed a single day's grants.

## GitHub and automatic deployment

The frontend, backend and deployment workflow live together in [Sahandhassani/Lucid-Dream](https://github.com/Sahandhassani/Lucid-Dream). Clone the project for future changes, and submit a pull request or push to main as the owner.

~~~sh
git clone https://github.com/Sahandhassani/Lucid-Dream.git
cd Lucid-Dream
npm ci
~~~

Source control excludes .env, SQLite data, build output, invitation hashes, generated member art in the database directory, and credential sheets. Bundled fictional artwork is intended for version control.

GitHub Actions checks pull requests and pushes with Node 24, the backend tests and the React build. Deployment is opt-in. In GitHub → Settings → Secrets and variables → Actions, add repository secrets BETA_HOST (the Droplet IPv4), BETA_USER (your SSH deploy user), BETA_SSH_KEY (a dedicated deployment private key), and BETA_KNOWN_HOSTS (the verified SSH host key line). Provision the corresponding public key in the deploy user's authorized_keys. For this existing setup, use a deploy account with access to Docker and to the original .env and invitation hashes. The default configuration directory is that account's ~/Dreamspace-Beta. On your Mac, ssh-keygen -F YOUR_DROPLET_IPV4 can show the previously trusted host-key line. Verify its fingerprint against the Droplet console before storing it in GitHub. Use the key line, without the comment header. Never place your personal SSH private key in the repository.

Set the repository **variable** BETA_DEPLOY to true after configuring these secrets. Each successful push to main then uploads the tested bundle to a new directory and recreates the beta containers with the existing data volume. It checks container health before declaring success. The server does not compile React. A manual Actions run on main also deploys when enabled. Prior release directories are available to switch back to an earlier app build compatible with the current database. Make a backup before database migrations.

## Development and operation

~~~sh
npm ci
npm test
npm run build
npm run dev
~~~

React is in src/, the API is in server/, and the one-time fictional content lives in seed/. Mobile clients can later call the same API. Assets for the original interactive brain sculpture and its licenses are in public/opening/. Generated demo dream illustrations live in public/assets/dreams/.

Moderation is available to the operator in the app container. List open reports with node scripts/moderation.mjs list. Use resolve REPORT_ID to close a report, or unpublish REPORT_ID to make the reported post private. Members can block and report other members, manage research permissions, export their data and delete their account. Before opening registration outside the friends beta, complete the operator and contact details in the policies and review them for the planned launch countries. Mobile store submission and real payments are outside this web test release.

Board membership is an operator-assigned rank. From the app container run node server/board-member.mjs grant USERNAME, or use revoke to remove that role. Appoint a person's own account. The shared board treasury remains in the ledger.
