# GitHub integration

Orbit uses one GitHub App per workspace. Workspace owners and admins start App registration in workspace settings. GitHub returns the App credentials to Orbit. Orbit saves the App ID and encrypts the private key and webhook secret in its database. Each project then selects an installed repository, chooses how issues are selected, and optionally enables automatic issue creation. No repository webhook and no Orbit API token are needed.

## Server setup

1. Give Orbit a public HTTPS URL that serves both the UI and `/api/v1/integrations/github/webhook` to GitHub. In production, set the server's canonical `ORBIT_PUBLIC_ORIGIN=https://orbit.example.com`. For local testing, use a public HTTPS tunnel to the Orbit web server with its `/api` proxy; Orbit uses the HTTPS domain open in your browser when you start App registration.
2. Generate a 32-byte key with `openssl rand -base64 32`. Store it as `ORBIT_APP_KEY`, or put it in a file and set `ORBIT_APP_KEY_FILE` to the file path. Keep this key outside the database and its backups. Orbit cannot verify webhooks or use the saved App credentials if the key is lost.
3. Restart Orbit. Do not set `GITHUB_CONNECTIONS` or the older `GITHUB_*` connection variables; Orbit no longer reads them.

For local development, `just dev` also loads a root `.env.local` file. Put `ORBIT_APP_KEY=<base64-key>` there. Keep the file private and out of Git. Open Orbit through a public HTTPS tunnel to the web server before you select **Register GitHub App**. You do not need to set `ORBIT_PUBLIC_ORIGIN` to the tunnel URL for this development flow. A plain `http://127.0.0.1` tab cannot register a GitHub App.

## Register the workspace App and connect a project

1. Open **Settings → GitHub** as a workspace owner or admin.
2. Enter a GitHub organization name if the organization should own the App, or leave it blank for a personal App. Select **Register GitHub App**. Orbit sends a private App manifest to GitHub; only the App owner can install it. Approve the registration on GitHub. GitHub sends a one-time code to Orbit, and Orbit stores the App credentials. This needs a reachable HTTPS origin.
3. Select **Install or change repositories** in workspace settings. Install the App on the GitHub account and select the repositories. GitHub sends installation events to Orbit.
4. Open **Tasks → Project settings → GitHub** and refresh after installation. Select a repository and a connection mode:
   - **Only issues with a label** (the default): enter a GitHub label and create the same label in GitHub. You can connect more projects to the same repository if each project uses a different label.
   - **All issues in this repository** (`import_all_issues`): Orbit syncs every issue in the repository without a label. This connection must be the only connection for that repository; disconnect other projects from it first.

   Optionally turn on **Push new tasks** (`push_new_tasks`, off by default) to create a GitHub issue automatically for new top-level tasks. Save. A project has one repository connection.
5. Add the project label to an issue or pull request in labeled mode, or use any issue in all-issues mode. Orbit creates one task in the selected project. Later GitHub edits update its title and body; close and reopen events update its status. A merged pull request completes its task. A pull request closed without a merge cancels its task. Reopening it moves the task to unstarted. Removing the label pauses updates, keeps the task, and shows a **GitHub sync paused** badge. Adding the label again resumes updates on the same task. Do not put two configured project labels on one issue or pull request.

If GitHub rejects the App manifest, fix the problem and select **Register GitHub App** again. A new attempt replaces the pending registration. GitHub sends [`installation` and `installation_repositories` events](https://docs.github.com/en/webhooks/webhook-events-and-payloads#installation) to all GitHub Apps automatically; these events must not appear in the manifest's `default_events` list.

### Two-way issue sync

Issue-linked tasks sync both ways. Orbit creates a GitHub issue when you select **Create GitHub issue** on a task, or automatically when **Push new tasks** is on and you create a new top-level task in the project. Automatic creation skips sub-issues, imported tasks, and tasks that already have a source URL. Creating an issue explicitly replaces the task's source URL with the GitHub issue URL. Orbit recognizes the issues it created with a hidden marker in the issue body; the marker is not part of the task description.

Later edits to the task title, description, and status update the GitHub issue. Unstarted and started statuses map to open; completed maps to closed with reason `completed`; cancelled and duplicate map to closed with reason `not_planned`. A closed GitHub issue with another reason maps back to completed, and `not_planned` maps to cancelled. Labels, assignees, priority, due dates, comments, attachments, and sub-issue relations do not sync, and an issue-linked task stays in its project.

If the task and its GitHub issue both change before sync, Orbit does not overwrite either side. The task shows a **GitHub sync conflict** badge with two actions: **Keep Orbit version** pushes the task's title, description, and status to GitHub, and **Use GitHub version** applies the issue's title, body, and status to the task. Conflict resolution requires permission to edit the task.

Trashing or deleting an Orbit task does not close, delete, or comment on its GitHub issue. The link is kept, and a later matching GitHub event can restore the same task with the current GitHub title, body, and status. In labeled mode, an event without the label keeps the task deleted and pauses sync.

Use **Import existing issues** in **Tasks → Project settings → GitHub** to create tasks for existing issues. It imports open issues by default, and the include-closed option also imports closed issues. Imports are idempotent, skip issues already linked to a task, show progress, and can be cancelled. Orbit never imports existing issues automatically.

The GitHub App needs Issues read-and-write permission (`issues: write`). New App registrations request write access; an existing App must have its Issues permission changed to read-and-write in GitHub, and installation owners may need to approve the change. Without write permission, creating or updating issues fails with a visible GitHub sync error. Issues created by Orbit are authored by the App's bot user, not the Orbit user.

A labeled pull request creates its own Orbit task, with its GitHub title, body, and pull-request link. Pull-request tasks remain read-only in Orbit and sync inbound-only, even when the project is in all-issues mode; a pull request always requires the project label. Orbit does not search the pull request title, body, or branch for an Orbit task URL. An unlabeled pull request does not create a task. Removing its project label pauses sync, and adding the label again resumes the same task.

GitHub App registration uses the [GitHub App manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest). GitHub sends signed events as described in its [webhook validation guide](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries). App installation is described in [GitHub's installation guide](https://docs.github.com/en/apps/using-github-apps/installing-your-own-github-app).
