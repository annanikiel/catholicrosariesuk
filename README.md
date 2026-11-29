# CatholicRosaries.uk

Website for **Catholic Rosaries UK**, a small business selling handmade, wire-linked rosaries on Etsy.

- **Website:** plain HTML and CSS in [`site/`](site/), hosted free on **GitHub Pages**.
- **Forms:** a small serverless backend on **AWS** in [`backend/`](backend/):
  - **Contact form:** emails each message to you, so you can just press Reply.
  - **Newsletter:** double opt-in sign-up (UK GDPR friendly), stored in DynamoDB, sent with **Amazon SES**, and every email has an unsubscribe link.

```
Browser ──► GitHub Pages (site/)
   │
   └─ form POST ──► API Gateway ──► Lambda ──► SES (sends email)
                                     └──────► DynamoDB (newsletter subscribers)
```

At this size it should cost little or nothing: Lambda, API Gateway and DynamoDB stay within or close to the AWS free tier, and SES charges about $0.10 per 1,000 emails.

## What's where

| Path | What it is |
| --- | --- |
| `site/content/*.json` | **All the website's text**: edit these to change the words (see "Editing the text" below) |
| `site/static/` | Files published as they are: `styles.css` (brand colours are CSS variables at the top), `script.js` (form handling), `config.js` (API address) and `images/` |
| `site/build/` | Turns the JSON into web pages. GitHub Actions runs it automatically. `build/data/places.json` is the city list for the map, from [GeoNames](https://www.geonames.org) (CC BY 4.0). |
| `backend/template.yaml` | AWS SAM template: the API, four Lambda functions, the DynamoDB table and the SES domain |
| `backend/aws-setup.yaml` | One-time setup you upload in the CloudFormation console: lets GitHub Actions deploy to AWS |
| `.github/workflows/` | Buttons in the Actions tab: deploy the website, deploy the backend, send a newsletter, run tests |
| `backend/src/` | Lambda code (Node.js 22, no dependencies to install) |
| `backend/scripts/send-newsletter.mjs` | Sends a newsletter to everyone who's confirmed |
| `backend/newsletters/` | Example newsletter (HTML and plain text) |

## Setting it up

Everything below is done by clicking in the AWS console and on GitHub. No command line needed.

You'll do these steps once. Allow an afternoon, plus about a day of waiting for AWS to approve sending email.

How it fits together: you create one small "setup" stack in the AWS console. It lets this repository's GitHub Actions sign in to your AWS account, but only from the `main` branch, and without any AWS keys stored in GitHub. After that, deploying the backend and sending a newsletter are both a **Run workflow** button in the **Actions** tab.

### 1. Put the website on GitHub Pages

1. In the GitHub repository, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Go to **Actions → Deploy website to GitHub Pages → Run workflow** (or push a change to `site/`).
3. The site appears at `https://<your-github-username>.github.io/catholicrosariesuk/`. The forms won't work until step 5.

### 2. One-time AWS setup (connect GitHub to AWS)

1. Sign in to the AWS console and switch the region (top right) to **Europe (London) eu-west-2**. Use this region throughout, so data stays in the UK.
2. On GitHub, open [`backend/aws-setup.yaml`](backend/aws-setup.yaml) and click **Download raw file**.
3. In AWS, open **CloudFormation → Create stack → With new resources (standard)**.
   - **Choose an existing template → Upload a template file**, and choose `aws-setup.yaml`. Click **Next**.
   - **Stack name:** `catholic-rosaries-setup`
   - Leave the parameters as they are, unless **IAM → Identity providers** already lists `token.actions.githubusercontent.com`. In that case set **CreateGitHubConnection** to `false`.
   - Click **Next**, **Next**, tick **"I acknowledge that AWS CloudFormation might create IAM resources"**, then **Submit**.
4. Wait for **CREATE_COMPLETE** (about a minute), open the **Outputs** tab and copy **RoleArn**.
5. On GitHub, go to **Settings → Secrets and variables → Actions**:
   - **Secrets** tab → **New repository secret**:
     - `AWS_ROLE_ARN`: the RoleArn you just copied
     - `OWNER_EMAIL`: the inbox where contact form messages should go
   - **Variables** tab → **New repository variable** (optional):
     - `FROM_ADDRESS`: the sender for all emails. Defaults to `Catholic Rosaries UK <hello@catholicrosaries.uk>`.

Secrets are never shown in logs, which matters because this repository is public.

### 3. Deploy the backend

1. On GitHub, go to **Actions → Deploy AWS backend → Run workflow** (branch `main`).
2. It runs the tests, then creates everything in AWS (takes 2–3 minutes). When it's done, open the run. The summary at the bottom lists:
   - **ApiUrl**: the address of your API.
   - **DkimRecord1–3**: three DNS records for the next step.

Run the same workflow again any time the backend changes. If the very first run fails part-way, delete the `catholic-rosaries-backend` stack in **CloudFormation** before running it again.

### 4. Set up Amazon SES (email sending)

> **Already have SES set up in another region?** The backend can send through any region's SES account. It's set to **Ireland (eu-west-1)** by default, because that's where this site's domain is verified and has production access. To use a different one, add a repository variable `SES_REGION` (e.g. `eu-west-2`) and redeploy. The subscriber list and the forms stay in London either way. Do the steps below in the console for the region that sends.

All of this is in the AWS console, under **Amazon SES** (still in eu-west-2).

1. **Verify the domain.** At your domain registrar, add the three DKIM records as `CNAME` records. The workflow summary shows them as `name -> value`, and **SES → Identities → catholicrosaries.uk → Authentication** shows the same three. Within an hour or so the identity shows *Verified*. This only adds email records. It doesn't touch the website, so it's fine to do before the domain points at GitHub Pages.
2. **Add a DMARC record** (helps emails land in the inbox rather than spam): a `TXT` record on `_dmarc.catholicrosaries.uk` with the value `v=DMARC1; p=none; rua=mailto:<your email>`.
   - Optionally, in **SES → Identities → catholicrosaries.uk → Custom MAIL FROM domain**, set `mail.catholicrosaries.uk` and add the two records it shows. This gives full SPF alignment.
3. **Request production access.** New SES accounts are in a "sandbox" and can only email addresses you've verified. Go to **SES → Account dashboard → Request production access**, and say: *"Transactional emails (contact form notifications and double opt-in confirmations) and a monthly newsletter to people who have confirmed their subscription, with one-click unsubscribe. Expected volume: under 1,000 emails a month."* Approval usually takes about a day.
   - While you wait, you can test by verifying your own address under **SES → Identities → Create identity → Email address**.
4. **Make sure the From address can receive email.** SES only *sends*, and people will reply to newsletters. Set up forwarding for `hello@catholicrosaries.uk` at your registrar, or set `FROM_ADDRESS` to an address you already read.

### 5. Connect the website to the API

1. On GitHub, go to **Settings → Secrets and variables → Actions → Variables** and add `API_BASE_URL` with the **ApiUrl** value.
2. Go to **Actions → Deploy website to GitHub Pages → Run workflow**.
3. Test both forms on the GitHub Pages site. Until production access comes through, use an email address you've verified in SES.

### 6. Last: point CatholicRosaries.uk at the site

1. In **Settings → Pages → Custom domain**, enter `catholicrosaries.uk` and save.
2. At your domain registrar, add these DNS records:
   - Four `A` records for `catholicrosaries.uk` (the "apex" or `@`): `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - A `CNAME` record for `www` pointing to `<your-github-username>.github.io`
3. Once GitHub shows the domain as verified, tick **Enforce HTTPS**.
4. Add a repository **variable** `SITE_URL` = `https://catholicrosaries.uk`, then run **Deploy AWS backend** again, so the links in confirmation and unsubscribe emails use the new address.

(GitHub's guide: <https://docs.github.com/pages/configuring-a-custom-domain-for-your-github-pages-site>)

## Editing the text

Every word on the website lives in the JSON files in [`site/content/`](site/content/):

| File | What it holds |
| --- | --- |
| `site.json` | Things on every page: Etsy link, menu, footer, form error messages |
| `home.json` | The home page, section by section, and the order of the sections |
| `privacy.json` | Privacy notice |
| `newsletter-confirm.json`, `unsubscribe.json` | The pages people reach from links in emails |
| `not-found.json` | The "page not found" page |

**To edit on GitHub:** open the file, click the pencil icon, make your change and click **Commit changes**. The **Deploy website to GitHub Pages** workflow rebuilds the site, and it's live in about a minute.

**If you make a mistake** (a missing comma, say), the workflow fails with a red ✗ and the live site stays as it was. Open the failed run to see which file and line to fix. Common slips:

- Every item in a list or block needs a comma after it, **except the last one**.
- Text goes inside straight double quotes: `"like this"`. For quotation marks *inside* text, use curly ones: `“like this”`. Apostrophes are fine either way, but `’` matches the rest of the site.

**Formatting inside text:**

- `*word*` → *italic*. Headings use this for the pink highlighted words.
- `**word**` → **bold**
- `[link text](https://example.com)` → a link. `{etsy}` anywhere in a link means your Etsy shop.
- Text starting with `[` and with no link address, like `[Your story…]`, shows in pink as a reminder to fill it in.

**Rotating text:** blocks with a `"variants"` list (the hero, Mission and closing sections) show one version at random on each visit, and never the same one twice in a row for the same visitor. Add, remove or edit versions freely; one version means it never changes. In Mission, each version's heading and intro paragraphs stay together, and `paragraphs` always shows underneath. To make the closing block rotate, give it a `"variants"` list of `heading` + `text` pairs.

**Reviews** are in `reviews.json`. Paste each Etsy review as a new `{ … }` block with `text`, `name`, `stars` (1–5), and optionally `product` and `date`. The page shows 3 at random on each visit; change `"show"` in the `reviews` block of `home.json` to show more or fewer. For buyers' privacy, use first names only, e.g. `"Maria"` or `"Maria K."`.

**The map** is built from `orders-map.json`. Add a line for each place a rosary has gone:

```json
{ "city": "Melbourne", "country": "Australia" },
```

- The build finds the coordinates itself from a list of about 220,000 places: every town over 1,000 people worldwide, and every village in the UK and Ireland.
- If a city appears more than once, it's shown as one dot, so adding a line for every order is fine.
- Use English country names. `UK`, `England`, `Scotland`, `USA` and so on all work.
- If two places share a name, add the state or county, e.g. `{ "city": "Portland", "country": "USA", "region": "Maine" }`. Otherwise the bigger one is used.
- For a small place the list doesn't know, add its coordinates: `{ "city": "Little Snoring", "country": "UK", "lat": 52.86, "lng": 0.91 }`. In Google Maps, right-click the place and click the numbers at the top of the menu to copy them.
- The map opens on the area set by `startView` in the `map` block of `home.json`, given as degrees `west`, `east`, `south` and `north` (currently the UK and most of Europe). The − button zooms out to the whole world, and ⟲ returns to the starting view. Remove `startView` to open on the whole world.
- Curved lines run from the `origin` in the `map` block of `home.json` (Manchester) to every dot.
- Dots that would overlap on screen merge into one bigger dot showing how many places it holds. Zooming in, or clicking the group, splits them apart, and the lines follow. A more detailed coastline loads automatically once someone zooms in.
- If a place can't be found, the site still publishes without it, and the workflow run shows a yellow warning that names it and says why.

**Changing the look:** `"theme"` at the top of `site.json` picks the design: `"original"` (pink), `"linen"` (warm neutrals) or `"chapel"` (white and sage). To try one without changing anything, add `?theme=linen` or `?theme=chapel` to the end of any page address. Only your browser tab sees it, and it stays for that tab as you click around. `?theme=original` switches back. The theme styles are in `site/static/theme-*.css`.

**Moving or hiding sections:** change `sectionOrder` at the top of `home.json`. Take a name out to hide that section. The menu links are in `site.json`.

**Adding a photo:**

1. Resize it first. About 1200px wide and under 200 KB is ideal; [Squoosh](https://squoosh.app) does this in the browser.
2. Upload it to `site/static/images/` on GitHub (**Add file → Upload files**).
3. In `home.json`, set the item's `"photo"` to the file's path, e.g. `"photo": "images/five-decade-agate.jpg"`, and describe it in `"photoAlt"` for people using screen readers, e.g. `"Five-decade rosary with purple agate beads and a Miraculous Medal"`.

This works for the products in `make`, the medals, and your own photo in `mission` (shown as a circle under the heading).

**Adding a product, bead type, medal, mystery or prayer:** copy one `{ … }` item in the list, paste it after the others, add a comma between them and change the words.

The emails themselves (the "please confirm" email and contact form notifications) are in `backend/src/lib/emails.mjs`. Changing those needs a backend redeploy.

## Sign-up emails

The wording of the two automatic emails is in [`backend/src/emails/`](backend/src/emails/):

| File | When it's sent |
| --- | --- |
| `confirmation.json` | Straight after someone signs up: "Please confirm your subscription", with the confirm button |
| `welcome.json` | Once they've confirmed: the welcome letter, with an unsubscribe link at the bottom |
| `already-subscribed.json` | If someone signs up again with an address that's already subscribed (at most once a day) |

Each file has a `subject`, an optional `heading`, `paragraphs`, an optional `button` (`label` and `url`), `afterButton` paragraphs and a `signoff` (one line per entry). Inside the text you can use `*italic*`, `**bold**` and `[link text](https://...)`. In `confirmation.json`, `{confirmUrl}` stands for the person's own confirm link, so keep it in the button's `url`.

Edit them on GitHub like the website text. When the change reaches `main`, the **Deploy AWS backend** workflow runs by itself: it checks the files and puts them live within a few minutes. If a file has a JSON mistake, the tests fail and the emails stay as they were.

## Thank-you page for order inserts

`https://catholicrosaries.uk/thankyou` is a private page for the cards you put in orders. Nothing on the website links to it, and search engines are asked not to list it. It has a thank-you message, the discount code with a **Copy code** button, a link for leaving an Etsy review, and the newsletter sign-up.

- **Wording and code:** `site/content/thank-you.json`. Change `"code"` when you change the discount on Etsy. In the discount `"text"`, `{code}` marks where the code appears, with its small **Copy** link. The `"link"` entries are the text links under each paragraph. The address comes from `"path"`. If you change it, make a new QR code.
- **QR code for printing:** `print/thankyou-qr.svg` (scales to any size, best for print) and `print/thankyou-qr.png` (1640×1640). Print it at least 2 cm wide and keep the white margin around it.
- Anyone with the link can see the code, so use a code you're happy for buyers to share.

## Google Analytics

Analytics is off until you add your Measurement ID, and even then it only runs for visitors who agree:

1. In [Google Analytics](https://analytics.google.com), go to **Admin → Data streams → Add stream → Web** and enter `https://catholicrosaries.uk`. Copy the **Measurement ID** (`G-XXXXXXXXXX`).
2. In `site/content/site.json`, put it in `"analytics": { "googleId": "G-XXXXXXXXXX" }` and commit.
3. Recommended in GA: **Admin → Data collection and modification → Data retention**: set event data to **14 months** (or less), and leave **Google signals** off.

What visitors see: a small banner, *"May I use cookies to count visits with Google Analytics?"*, with **Accept** and **No thanks** buttons. The wording is in `site.json` under `analytics.banner`. Google's script only loads after **Accept**: before that, and after **No thanks**, nothing is sent to Google and no `_ga` cookies are set. **Cookie settings** in every page's footer reopens the banner, and choosing **No thanks** there deletes the cookies. Newsletter sign-ups (`sign_up`) and contact messages (`generate_lead`) are counted as events, so you can see them in GA.

This follows the ICO's rules for analytics cookies (UK GDPR and PECR), and the privacy notice already describes it.

## Sending a newsletter

1. On GitHub, open the `backend/newsletters` folder on `main` and use **Add file → Create new file** to make two files with the same name: e.g. `2026-12-advent.html` and `2026-12-advent.txt`. Copy `example.html` and `example.txt` to start from. Don't add an unsubscribe link: one is added to every email automatically, along with the headers that make Gmail and Outlook show their own Unsubscribe button.
   - The repository is public, so anyone could read the newsletter here before you send it.
2. Go to **Actions → Send newsletter → Run workflow** and fill in the file name (`2026-12-advent`) and subject line.
3. Run it three times, changing **mode** each time:
   1. `dry-run`: shows how many subscribers it will go to. Nothing is sent.
   2. `test`: sends one copy to your `OWNER_EMAIL`. Check it on your phone too.
   3. `send-to-everyone`: sends it to everyone.

Workflow logs on a public repository are public, so the script never prints anyone's email address. The log does show the number of subscribers.

## How the forms work

**Contact form** (`POST /contact`): validates the name, email and message, then sends them to `OwnerEmail` through SES with *Reply-To* set to the visitor. Messages aren't stored anywhere else.

**Newsletter** (double opt-in):

1. `POST /subscribe` saves the address as *pending* and emails a confirmation link. Pending sign-ups are deleted automatically after 7 days (DynamoDB TTL). The same address won't get more than one confirmation email every 10 minutes, and the response never reveals whether someone is already subscribed.
2. The link opens `newsletter-confirm.html`, where the person presses **Confirm**, which calls `POST /subscribe/confirm`. A button press (instead of confirming as soon as the link opens) stops email security scanners from confirming on someone's behalf.
3. Unsubscribing (`POST /unsubscribe`) deletes the address completely. It works from `unsubscribe.html` and from the email app's own one-click button (RFC 8058).

**Spam protection:**

- **Bots:** each form has a hidden "honeypot" field and a minimum time-to-submit. Bots that trip either get a fake success and nothing is sent.
- **Per computer:** one IP address can make at most 5 sign-ups and 5 contact messages an hour (`backend/src/lib/ratelimit.mjs`). Over that, the form says "Lots of messages are coming in just now". The IP is stored only as a scrambled hash and deleted after the hour.
- **Per address:** a confirmation email goes to the same address at most once every 10 minutes, and an "already subscribed" note at most once a day.
- **Whole API:** at most 5 requests a second (bursts of 10) across everyone, which caps costs.
- **Contact form:** it only ever emails you, so it can't be used to send email to other people.
- **Double opt-in:** nobody is added without clicking the link sent to their own inbox, and the page never reveals whether an address is subscribed.
- **Next step if spam ever gets through:** [Cloudflare Turnstile](https://www.cloudflare.com/products/turnstile/), an invisible CAPTCHA.

**Logs** are kept for 30 days. The subscribers table has point-in-time backups and is kept even if the stack is deleted.

## Developing

- **Preview the site on your computer** (needs [Node.js](https://nodejs.org)): run `npm ci --prefix site` once, then `node site/build/build.mjs`, which builds into `_site/`, then `python3 -m http.server -d _site 8080` and go to <http://localhost:8080>. To test the forms locally, add `http://localhost:8080` to the `ALLOWED_ORIGINS` variable, redeploy the backend, and put the ApiUrl in `site/static/config.js`.
- **Backend tests:** `cd backend && npm install && npm test`. They run against in-memory stand-ins for DynamoDB and SES, so no AWS account is needed. GitHub Actions runs them, plus `cfn-lint` on the template, on every push.
- **Redeploy the backend** after changing it: **Actions → Deploy AWS backend → Run workflow**. If you prefer the command line, `sam deploy --guided --region eu-west-2 --stack-name catholic-rosaries-backend` from `backend/` also works.

## Still to do

- [ ] Mission section: replace `[Your story …]` in `site/content/home.json`.
- [ ] Privacy notice: check the contact message retention period (`[2 years]`) in `site/content/privacy.json`. If you aren't already, [register with the ICO](https://ico.org.uk/for-organisations/data-protection-fee/) (most small businesses pay the lowest tier, and some are exempt).
- [ ] **Photos:** products, medals and optionally one of you (see "Adding a photo" above).
- [ ] Optional: self-host the two fonts instead of loading them from Google Fonts, so visitors' browsers don't connect to Google.

## Brand

- Ink/brown `#2A0B14` and pink `#E8788A` come from the logo. Buttons use only these two.
- Gem accents (purple `#8E4DB8`, green `#2F8A63`, amber `#E39A3B`) are used sparingly, only as small dots.
- Fonts: Fraunces (headings) and Nunito Sans (body).
- Ethos: "contemplatives in action": finding silence in your heart in the busyness of daily life.
