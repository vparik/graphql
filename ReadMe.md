# Understanding app.js — A Complete Guide

This document explains **everything** in `app.js` from scratch.
No prior GraphQL or JWT knowledge required.

---

## Table of Contents

1. [The Big Picture — How it all works](#1-the-big-picture)
2. [Global State](#2-global-state)
3. [What is HTTP? What is fetch()?](#3-what-is-http-what-is-fetch)
4. [Authentication — What is Basic Auth?](#4-authentication--what-is-basic-auth)
5. [What is a JWT?](#5-what-is-a-jwt)
6. [Decoding the JWT to get the User ID](#6-decoding-the-jwt-to-get-the-user-id)
7. [What is GraphQL?](#7-what-is-graphql)
8. [The gql() helper function](#8-the-gql-helper-function)
9. [What is async / await?](#9-what-is-async--await)
10. [What is Promise.all()?](#10-what-is-promiseall)
11. [Every GraphQL Query Explained](#11-every-graphql-query-explained)
12. [Data Processing — How raw data becomes charts](#12-data-processing--how-raw-data-becomes-charts)
13. [SVG Charts — How they are drawn](#13-svg-charts--how-they-are-drawn)
14. [The Radar Chart — Math explained](#14-the-radar-chart--math-explained)
15. [Error Handling](#15-error-handling)
16. [The Full Flow, Step by Step](#16-the-full-flow-step-by-step)

---

## 1. The Big Picture

The app does exactly **four things** in order:

```
User types login → POST to /api/auth/signin → get JWT back
                         ↓
          Decode JWT → extract userId
                         ↓
      Send GraphQL queries → get user data, XP, skills, etc.
                         ↓
         Process data → draw SVG charts on the page
```

That's it. The whole `app.js` is those four steps.

---

## 2. Global State

```js
let TOKEN = null;
let DOMAIN = 'platform.zone01.gr';
```

These are the only two **global variables** in the whole file.

- `TOKEN` starts as `null`. After login succeeds, it holds the JWT string.
  Every GraphQL request uses this token to prove who you are.
- `DOMAIN` is the school's server address. It's used to build all URLs.
  The user can change it in the login form.

Everything else is local — variables inside functions that disappear when
the function finishes. This keeps the code clean and predictable.

---

## 3. What is HTTP? What is fetch()?

**HTTP** is how browsers talk to servers. Every request has:
- A **method** — most common are `GET` (read) and `POST` (send data)
- A **URL** — where to send the request
- **Headers** — metadata, like "what format am I sending?" or "who am I?"
- A **body** — optional data payload (used in POST requests)

**`fetch()`** is the browser's built-in way to make HTTP requests in JavaScript.

```js
// Simplest possible fetch — a GET request
const response = await fetch('https://example.com/api/data');
const data = await response.json(); // parse the response as JSON
```

In our app, every request is a `POST` because we're always sending data
(either credentials or a GraphQL query).

---

## 4. Authentication — What is Basic Auth?

When you log in, the app calls:

```js
const res = await fetch(`https://${DOMAIN}/api/auth/signin`, {
  method: 'POST',
  headers: { 'Authorization': `Basic ${btoa(`${id}:${pw}`)}` }
});
```

**Basic Authentication** is a simple standard:
- Take your username and password, join them with a colon: `john:mypassword`
- Encode that string in **Base64**: `btoa()` does this in the browser
- Put it in the `Authorization` header as `Basic <encoded>`

```
"john:mypassword"
        ↓  btoa()
"am9objpteXBhc3N3b3Jk"
        ↓  sent as header
Authorization: Basic am9objpteXBhc3N3b3Jk
```

The server decodes it, checks the credentials, and if correct, returns
a JWT token. Base64 is **not encryption** — it's just encoding. The security
comes from using HTTPS (the `https://` in the URL), which encrypts the
entire request so nobody can intercept it in transit.

**After login**, the server returns a JWT. We extract it like this:

```js
let body = await res.json();
// The server might wrap it in an object like { token: "..." }
// or just return the string directly. We handle both:
if (typeof body === 'object' && body !== null) {
  body = body.token || body.access_token || body.jwt || Object.values(body)[0];
}
TOKEN = String(body).replace(/^"|"$/g, ''); // strip any extra quote marks
```

---

## 5. What is a JWT?

**JWT** stands for **JSON Web Token**. It's a string that looks like this:

```
eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOjQyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c
```

It has **three parts**, separated by dots:

```
HEADER . PAYLOAD . SIGNATURE
```

- **Header** — says what algorithm was used to sign it (e.g. HS256)
- **Payload** — the actual data (user ID, expiry time, permissions, etc.)
- **Signature** — a cryptographic proof that the token wasn't tampered with

Each part is **Base64url encoded** (like Base64 but URL-safe).

### Why tokens instead of passwords?

Once you log in and get a token:
- You never send your password again
- The token has an expiry time built in
- The server can verify the token is real without looking anything up in a database
- If the token is stolen, it eventually expires automatically

### What's inside our token?

The school's platform uses **Hasura** (a GraphQL engine) which puts its own
custom claims in the token's payload:

```json
{
  "sub": "42",
  "https://hasura.io/jwt/claims": {
    "x-hasura-user-id": "42",
    "x-hasura-default-role": "user",
    "x-hasura-allowed-roles": ["user"]
  }
}
```

The `x-hasura-user-id` tells Hasura which user this token belongs to,
so it can enforce permissions — you can only see your own data.

---

## 6. Decoding the JWT to get the User ID

```js
const payload = JSON.parse(atob(TOKEN.split('.')[1]));
const claims  = payload['https://hasura.io/jwt/claims'] || {};
const userId  = parseInt(claims['x-hasura-user-id'] || payload.sub);
```

Step by step:

```
TOKEN.split('.')       →  ['HEADER', 'PAYLOAD', 'SIGNATURE']
          [1]          →  'PAYLOAD'  (the middle part)
     atob(...)         →  decode Base64 → raw JSON string
  JSON.parse(...)      →  convert JSON string → JavaScript object
```

Then we look inside the Hasura claims for `x-hasura-user-id`.
If that's not there, we fall back to `payload.sub` (the standard JWT
"subject" field, which also contains the user ID).

**Why do we need the userId?**
Every GraphQL query we make filters by `userId` — this ensures we only
fetch OUR data, not everyone's.

> Note: We're only READING the payload — we're not verifying the signature.
> The server verifies the signature when we send it with requests.
> We just need the userId from it to build our queries.

---

## 7. What is GraphQL?

### REST vs GraphQL

The traditional way to get data from a server is **REST API**:
- `GET /users/42` → returns user info
- `GET /users/42/transactions` → returns transactions
- `GET /users/42/skills` → returns skills
- Three separate requests, each returning fixed data

**GraphQL** is different. There's a **single endpoint** and you send a
**query** describing exactly what data you want:

```graphql
{
  user(where: { id: { _eq: 42 } }) {
    id
    login
    campus
    auditRatio
  }
}
```

The server returns **exactly** that — nothing more, nothing less:

```json
{
  "data": {
    "user": [
      {
        "id": 42,
        "login": "john.doe",
        "campus": "athens",
        "auditRatio": 1.23
      }
    ]
  }
}
```

### Key concepts

**Tables become top-level fields.** The database table `user` becomes
`user(...)` in the query. The table `transaction` becomes `transaction(...)`.

**Columns become the fields you select.** Inside the curly braces,
you list exactly which columns you want back:
```graphql
user {
  id        # ← column "id" from the user table
  login     # ← column "login"
  campus    # ← column "campus"
}
```

**Relationships become nested fields.** If a table has a foreign key to
another table, you can traverse it in one query:
```graphql
transaction {
  amount
  object {      # ← join to the "object" table via the objectId foreign key
    name
    type
  }
}
```

This is the killer feature of GraphQL — one request, deeply nested data,
no multiple round trips.

**Filtering with `where`.** This is like SQL's `WHERE` clause:
```graphql
# SQL equivalent: WHERE userId = 42 AND type = 'xp'
transaction(where: { userId: {_eq: 42}, type: {_eq: "xp"} })
```

The `_eq` means "equals". Other operators:
- `_neq` — not equal
- `_gt` / `_lt` — greater / less than
- `_ilike` — case-insensitive pattern match (SQL ILIKE), e.g. `"skill_%"` matches anything starting with "skill_"
- `_in` — value is in a list

**Ordering with `order_by`.**
```graphql
transaction(order_by: { createdAt: asc })   # oldest first
transaction(order_by: { amount: desc })      # largest first
```

**Limiting results with `limit`.**
```graphql
progress(limit: 50)   # return at most 50 rows
```

### How GraphQL requests work over HTTP

A GraphQL query is just a **POST request** with JSON body:

```json
{
  "query": "{ user(where: {id: {_eq: 42}}) { login campus } }"
}
```

The response is always:
```json
{
  "data": { ... },      // your data if success
  "errors": [ ... ]     // error details if something went wrong
}
```

---

## 8. The gql() helper function

```js
async function gql(query) {
  const res = await fetch(`https://${DOMAIN}/api/graphql-engine/v1/graphql`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${TOKEN}`
    },
    body: JSON.stringify({ query })
  });
  const data = await res.json();
  if (data.errors) throw new Error(data.errors[0].message);
  return data.data;
}
```

This function wraps every GraphQL request so we don't repeat ourselves.
It does three things:

1. **Sends the query** — POSTs to the GraphQL endpoint with the query in the body
2. **Authenticates** — puts the JWT in the `Authorization: Bearer <token>` header.
   This is different from Basic auth — `Bearer` means "I have a token, here it is".
   Hasura reads this token, verifies its signature, and uses the `x-hasura-user-id`
   inside it to know which user's data to return.
3. **Handles errors** — if the response has `errors`, throws so the caller
   can catch it. Otherwise returns `data` directly (unwrapping one level).

So when we write:
```js
const result = await gql(`{ user { login } }`);
// result is already data.data, so:
const login = result.user[0].login;
```

---

## 9. What is async / await?

JavaScript is **single-threaded** — it can only do one thing at a time.
When you make a network request, it could take 500ms. You don't want the
whole page to freeze.

The solution is **asynchronous** code. Instead of waiting, you do other things
and come back when the result arrives.

`async/await` is modern JavaScript's way to write async code that READS like
synchronous code:

```js
// Without async/await (old way — "callback hell"):
fetch(url, options)
  .then(res => res.json())
  .then(data => {
    // do something with data
    fetch(anotherUrl)
      .then(res => res.json())
      .then(data2 => { /* ... */ })
  })

// With async/await (modern — much cleaner):
async function loadData() {
  const res  = await fetch(url, options);   // wait here
  const data = await res.json();            // wait here too
  // now data is ready, use it normally
  const res2  = await fetch(anotherUrl);
  const data2 = await res2.json();
}
```

**Rules:**
- You can only use `await` inside a function marked `async`
- `await` pauses that function, but not the rest of the browser
- An `async` function always returns a Promise

---

## 10. What is Promise.all()?

```js
const [skillRes, levelRes] = await Promise.all([
  gql(`{ transaction(where: { type: {_ilike: "skill_%"} }) { type amount } }`),
  gql(`{ transaction(where: { type: {_eq: "level"} })     { amount }       }`)
]);
```

`Promise.all()` takes an **array of Promises** and runs them **in parallel**
— both requests fire at the same time. It waits until ALL of them finish,
then gives you an array of results.

```
Without Promise.all:         With Promise.all:
  Request A → wait 300ms       Request A ─────┐
  Request B → wait 300ms       Request B ─────┤ both fire at once
  Total: 600ms                               ↓ wait for slowest
                               Total: ~300ms
```

We use it when two queries don't depend on each other's results — fetching
skills and fetching level are independent, so we run them together.

---

## 11. Every GraphQL Query Explained

### Query 1 — User info

```graphql
{
  user(where: {id: {_eq: 42}}) {
    id login campus createdAt attrs auditRatio totalUp totalDown
  }
}
```

Fetches one row from the `user` table where `id = 42`.

- `login` — username (e.g. "john.doe")
- `campus` — which school campus
- `attrs` — a JSON blob with extra info like firstName, lastName, email
- `auditRatio` — `totalUp / totalDown`, pre-calculated by the platform
- `totalUp` — total bytes of code you have audited for others
- `totalDown` — total bytes of code others have audited for you

**Why `user(...)` returns an array?**
GraphQL always returns arrays for table queries (even if you expect one row).
That's why we take `userRes.user[0]` — the first (and only) element.

---

### Query 2 — XP Transactions

```graphql
{
  transaction(
    where: { userId: {_eq: 42}, type: {_eq: "xp"} }
    order_by: { createdAt: asc }
  ) {
    amount createdAt path
    object { name type }
  }
}
```

The `transaction` table records every reward given to a student.
The `type` column can be:
- `"xp"` — XP earned by completing a project
- `"up"` — you audited someone else's code (you went "up")
- `"down"` — someone audited your code (they went "down" on your behalf)
- `"level"` — a level milestone
- `"skill_go"`, `"skill_algo"`, etc. — skill point updates

We filter `type = "xp"` to get only XP-earning events.
`order_by: { createdAt: asc }` gives them oldest-first, which we need
to build a cumulative XP timeline.

The nested `object { name type }` traverses the foreign key `objectId` to
get the project name and type (e.g. "binary-search", "exercise").

---

### Query 3 — Progress

```graphql
{
  progress(
    where: { userId: {_eq: 42}, isDone: {_eq: true} }
    order_by: { updatedAt: desc }
    limit: 50
  ) {
    id grade updatedAt path
    object { name type }
  }
}
```

The `progress` table tracks a student's attempt on each project.

- `isDone: true` — only finished attempts (not in-progress)
- `grade` — a float. `>= 1.0` means passed. `< 1.0` means failed.
  (e.g. `1.0` = exactly passed, `1.2` = passed with bonus questions, `0.8` = failed)
- `limit: 50` — we only need the 50 most recent for display
- `order_by: { updatedAt: desc }` — newest first

---

### Query 4 — Skill Transactions

```graphql
{
  transaction(
    where: {
      userId: {_eq: 42},
      type: {_ilike: "skill_%"}
    }
    order_by: { createdAt: desc }
  ) {
    type
    amount
  }
}
```

Skills are stored as regular transactions but with types like
`"skill_go"`, `"skill_algo"`, `"skill_front-end"`, etc.

`_ilike "skill_%"` means "case-insensitively matches the pattern `skill_`
followed by anything". The `%` is a wildcard character (like `*` in file paths).

The same skill type appears multiple times as you improve — the platform
writes a new transaction every time your skill level changes.
We keep only the **highest** amount:

```js
const skillMap = {};
(skillRes.transaction || []).forEach(t => {
  if (!skillMap[t.type] || t.amount > skillMap[t.type]) {
    skillMap[t.type] = t.amount;
  }
});
```

This gives us the current peak level for each skill.

---

### Query 5 — Level

```graphql
{
  transaction(
    where: { userId: {_eq: 42}, type: {_eq: "level"} }
    order_by: { amount: desc }
    limit: 1
  ) { amount }
}
```

Level milestones are also stored as transactions with `type = "level"`.
`order_by: { amount: desc } limit: 1` gives us the highest level reached.

If no level transaction exists, we estimate it:
```js
function estimateLevelFromXP(xp) {
  return Math.min(Math.floor(xp / 5000), 60); // rough: 1 level ≈ 5000 XP
}
```

---

## 12. Data Processing — How raw data becomes charts

### XP per month

```js
const monthMap = {};
transactions.forEach(t => {
  const d   = new Date(t.createdAt);
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  // key is like "2024-03" — year and zero-padded month
  monthMap[key] = (monthMap[key] || 0) + (t.amount || 0);
});
```

We group all XP transactions by year-month. Each transaction has a
`createdAt` timestamp like `"2024-03-15T10:30:00Z"`. We extract year
and month, then sum all XP earned in that month.

`padStart(2, '0')` ensures months are zero-padded: `"3"` becomes `"03"`,
so string sorting (`"2024-03"`, `"2024-10"`) works correctly.

### Cumulative XP

```js
let cum = 0;
const cumulative = xpPerMonth.map(v => (cum += v));
// If xpPerMonth = [1000, 2000, 500]
// cumulative =    [1000, 3000, 3500]  ← running total
```

`Array.map()` transforms each element. Here we use a running total
(`cum`) that increases with each month.

### Pass rate

```js
const graded  = progresses.filter(p => p.grade != null);
const passed  = graded.filter(p => p.grade >= 1).length;
const rate    = graded.length ? Math.round((passed / graded.length) * 100) : 0;
```

`filter()` creates a new array with only elements that match the condition.
We first filter out entries with no grade (null), then count how many
have `grade >= 1` (passed), then calculate the percentage.

### Aggregating XP by project

```js
const map = {};
transactions.forEach(t => {
  const name = t.object?.name || t.path?.split('/').pop() || 'unknown';
  map[name] = (map[name] || 0) + (t.amount || 0);
});
const sorted = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 10);
```

- `t.object?.name` — the `?.` is "optional chaining": if `t.object` is null,
  return `undefined` instead of throwing an error
- `t.path?.split('/').pop()` — split path by `/` and take the last segment
  (e.g. `"/athens/piscine-go/quest-01"` → `"quest-01"`)
- `Object.entries(map)` — converts `{ "binary-search": 5000 }` to
  `[["binary-search", 5000], ...]`
- `.sort((a, b) => b[1] - a[1])` — sorts descending by XP amount
- `.slice(0, 10)` — keep only top 10

---

## 13. SVG Charts — How they are drawn

SVG (Scalable Vector Graphics) is an XML-based format for drawing shapes
in the browser using coordinates.

Key SVG elements used:

```svg
<!-- Rectangle at position (x=10, y=20), size 100×50, rounded corners -->
<rect x="10" y="20" width="100" height="50" rx="4" fill="#7c3aed"/>

<!-- Line from (0,0) to (100,100) -->
<line x1="0" y1="0" x2="100" y2="100" stroke="#2a2a3a"/>

<!-- Text centered at (200,100) -->
<text x="200" y="100" text-anchor="middle" fill="white">Hello</text>

<!-- Arbitrary polygon -->
<polygon points="0,0 100,0 50,100" fill="blue"/>

<!-- Curved path (used for donut arcs) -->
<path d="M 100 0 A 100 100 0 0 1 200 100" fill="none" stroke="green"/>
```

### The coordinate system

SVG uses a **viewBox** — a virtual canvas. Our XP chart has:
```html
<svg viewBox="0 0 500 200">
```
This means the canvas is 500 units wide, 200 units tall. The SVG will
**scale** to fill whatever HTML space it's given, but internally all
calculations use these virtual units.

### How bar heights are calculated

To draw a bar for a month with 3000 XP when the maximum is 10000 XP:

```js
const chartH = 138;       // total chart height in SVG units
const maxBar = 10000;     // highest monthly XP
const xp     = 3000;

const barHeight = (xp / maxBar) * chartH;
// = (3000 / 10000) * 138 = 41.4 units tall

const y = pad.top + chartH - barHeight;
// bars grow upward from the bottom, so y position = bottom minus height
```

---

## 14. The Radar Chart — Math Explained

The radar (spider) chart places skills around a circle. Each skill gets
an **angle** based on its position:

```js
const n         = skills.length;   // e.g. 8 skills
const angleStep = (Math.PI * 2) / n;  // full circle ÷ 8 = 0.785 radians
```

`Math.PI * 2` = 360 degrees in radians (6.283...). Dividing by `n` gives
the angle between each spoke.

To get the X,Y coordinate of a point on a spoke:

```js
const px = (i, r) => cx + r * Math.cos(i * angleStep - Math.PI / 2);
const py = (i, r) => cy + r * Math.sin(i * angleStep - Math.PI / 2);
```

- `i` is the skill index (0, 1, 2...)
- `r` is how far from the center (0 = center, `maxR` = edge)
- `cx, cy` is the center point
- We subtract `Math.PI / 2` (90 degrees) to start from the top instead of the right

```
Without - Math.PI/2:    With - Math.PI/2:
   skill 0 → right         skill 0 → top
   skill 1 → lower-right   skill 1 → upper-right
   ...                      ...
```

**Converting skill amount to radius:**
```js
const r = (s.amount / maxAmt) * maxR;
// If skill = 50, max = 100, maxR = 170:
// r = (50/100) * 170 = 85 units from center
```

So a skill at 50% strength is plotted halfway out from the center.

The filled polygon connects all those points:
```js
const pts = skills.map((s, i) => {
  const r = (s.amount / maxAmt) * maxR;
  return `${px(i, r).toFixed(2)},${py(i, r).toFixed(2)}`;
}).join(' ');
// → "170.00,90.50 210.30,145.20 ..."

html += `<polygon points="${pts}" fill="..." stroke="..."/>`;
```

---

## 15. Error Handling

```js
try {
  // risky code — network requests, parsing, etc.
  const data = await gql(`{ user { login } }`);
} catch (e) {
  // if anything throws, land here
  console.error(e);
  document.getElementById('user-name').textContent = '⚠ ' + e.message;
} finally {
  // runs whether success or error
  setLoading(false);
}
```

`try/catch/finally` is JavaScript's error handling:
- `try` — attempt the code
- `catch (e)` — if anything goes wrong (network error, bad JSON, null
  reference, etc.), `e` contains the error and we handle it gracefully
- `finally` — always runs, used here to always hide the loading spinner

The `.catch()` on individual queries:
```js
gql(`{ transaction(...) { ... } }`).catch(() => ({ transaction: [] }))
```
This is a "soft" fallback — if this specific query fails (e.g. the table
doesn't exist on this school's platform), we return empty data instead of
crashing the whole page. Skills still won't show, but the rest of the
profile will load fine.

---

## 16. The Full Flow, Step by Step

Here is exactly what happens when you click "Sign In":

```
1. login() runs
   ├── Reads username, password, domain from the form
   ├── Calls fetch() POST to /api/auth/signin
   │   └── With Authorization: Basic base64(user:pass)
   ├── Server checks credentials, returns JWT string
   └── Stores JWT in global TOKEN variable

2. showProfile() runs
   ├── Hides login page, shows profile page
   ├── Calls setLoading(true) — shows spinner
   │
   ├── DECODES JWT (no network needed)
   │   └── Extracts userId from the payload
   │
   ├── QUERY 1: user info
   │   └── gql({ user(where: id = userId) { login campus ... } })
   │       └── Returns: { user: [{ login: "john", campus: "athens", ... }] }
   │
   ├── QUERY 2: XP transactions
   │   └── gql({ transaction(type = "xp", ordered by date) { amount createdAt ... } })
   │       └── Returns: { transaction: [{ amount: 5000, createdAt: "...", ... }, ...] }
   │
   ├── QUERY 3: Progress records
   │   └── gql({ progress(isDone = true) { grade updatedAt ... } })
   │       └── Returns: { progress: [{ grade: 1.0, ... }, ...] }
   │
   ├── QUERIES 4+5 in PARALLEL (Promise.all):
   │   ├── gql({ transaction(type LIKE "skill_%") { type amount } })
   │   └── gql({ transaction(type = "level") { amount } })
   │
   ├── PROCESSES raw data:
   │   ├── Groups XP by month → monthMap
   │   ├── Calculates cumulative XP → cumulative[]
   │   ├── Counts pass/fail rates
   │   ├── Groups XP by project name → top 10
   │   └── Deduplicates skills → keeps highest amount per skill type
   │
   ├── RENDERS everything:
   │   ├── renderHero()        — fills in name, campus, avatar initials
   │   ├── renderStats()       — fills in the 4 stat cards
   │   ├── renderXPChart()     — draws bar+line SVG
   │   ├── renderRatioChart()  — draws pass/fail donut SVG
   │   ├── renderProjectChart()— draws top-10 bar chart SVG
   │   ├── renderAuditBars()   — draws done vs received bars SVG
   │   ├── renderLevelDonut()  — draws level progress ring SVG
   │   ├── renderSkillsChart() — draws two radar charts + HTML tables
   │   └── renderActivity()    — fills in the recent activity HTML table
   │
   └── setLoading(false) — hides spinner
```

Every render function follows the same pattern:
1. Get the SVG element (or container) by ID
2. If no data, show a "No data" message
3. Calculate positions/sizes from the data
4. Build an HTML/SVG string
5. Set `element.innerHTML = html`

---

## Quick Reference — Key JavaScript Concepts Used

| Concept | What it does | Example in code |
|---|---|---|
| `async/await` | Wait for network without freezing | `const data = await gql(...)` |
| `fetch()` | Make HTTP requests | `fetch(url, { method: 'POST', ... })` |
| `btoa()` | Encode string to Base64 | `btoa("user:pass")` |
| `atob()` | Decode Base64 to string | `atob(TOKEN.split('.')[1])` |
| `JSON.parse()` | String → JS object | `JSON.parse('{"a":1}')` |
| `JSON.stringify()` | JS object → string | `JSON.stringify({ query })` |
| `?.` optional chaining | Access nested safely | `t.object?.name` |
| `??` nullish coalescing | Fallback if null/undefined | `levelTxn?.amount ?? estimate` |
| `.filter()` | Keep array items matching condition | `progresses.filter(p => p.grade >= 1)` |
| `.map()` | Transform every array item | `months.map(m => monthMap[m])` |
| `.reduce()` | Accumulate array to single value | `xpTxns.reduce((s,t) => s + t.amount, 0)` |
| `.sort()` | Sort array | `.sort((a, b) => b[1] - a[1])` |
| `Promise.all()` | Run multiple async things in parallel | `await Promise.all([gql(...), gql(...)])` |
| Template literals | String with embedded expressions | `` `Bearer ${TOKEN}` `` |
| `try/catch/finally` | Handle errors gracefully | Wraps all data fetching |
| `Object.entries()` | Convert object to `[key, value]` array | `Object.entries(skillMap)` |
| `Math.PI` | π (3.14159...) | Used in radar/donut arc calculations |
| `Math.cos/sin` | Trigonometry for circular layouts | Radar chart coordinates |