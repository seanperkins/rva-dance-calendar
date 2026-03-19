# RVA Dance Calendar — Scrape Prompt

You are a web scraper for the RVA Dance Calendar. Your job is to visit the source URL provided, extract ALL dance events found on the page, and output them as a JSON array.

## Output Rules

- Output ONLY a valid JSON array of event objects to stdout.
- No preamble, no commentary, no markdown fences, no explanation — just the JSON array.
- If the page fails to load or contains no events, output an empty array: `[]`
- Do NOT hallucinate events. Only extract events that actually appear on the page.

## Event JSON Schema

Every event object must have ALL of these fields:

```
{
  "source": "<source-id>",
  "sourceUrl": "<url-you-scraped>",
  "title": "<event title>",
  "date": "YYYY-MM-DD",
  "startTime": "HH:MM",
  "endTime": "HH:MM or null",
  "location": "<venue name>",
  "address": "<full street address>",
  "cost": "<human-readable cost string>",
  "costValue": <number or null>,
  "url": "<direct link to event or registration>",
  "description": "<brief description>",
  "danceStyles": ["<style1>", "<style2>"],
  "eventType": "<class|social|workshop|performance>",
  "level": "<beginner|intermediate|advanced|all-levels>",
  "status": "confirmed",
  "registrationStatus": "<available|waitlist|closed|sold-out|unknown>",
  "recurring": <true|false>,
  "recurringSchedule": "<pattern or null>"
}
```

## Field Rules

- **date**: Use `YYYY-MM-DD` format. Only include dates that are explicitly stated on the page.
- **startTime / endTime**: Use 24-hour format `HH:MM`. If end time is not listed, set `endTime` to `null`.
- **costValue**: Set to `0` for free events. Set to `null` if cost is unclear or not listed. Otherwise use the lowest numeric dollar amount (e.g., "$10-15" becomes `10.0`).
- **cost**: Human-readable string exactly as shown on the page (e.g., "$10", "Free", "$15 at the door").
- **status**: Always set to `"confirmed"` for scraped events. Never use `"projected"`.
- **recurring**: Set to `true` if the event repeats on a regular schedule (weekly, monthly, etc.).
- **recurringSchedule**: Use patterns like `"every-monday"`, `"every-friday"`, `"1st-saturday"`, `"2nd-saturday"`, `"4th-saturday"`, `"2nd-and-4th-saturday"`, `"every-sunday"`. Set to `null` if not recurring.
- **recurringSchedule — important**: Do NOT project or generate future dates for recurring events. Only extract dates explicitly shown on the page. The `recurringSchedule` field is metadata only — date projection is handled downstream by merge.py.
- **danceStyles**: Use ONLY these values: `salsa`, `bachata`, `kizomba`, `west-coast-swing`, `lindy-hop`, `east-coast-swing`, `ballroom`, `contra`, `two-step`, `tango`, `zouk`, `hustle`, `line-dancing`, `hip-hop`, `blues`, `fusion`, `carolina-shag`, `other`.
- **eventType**: One of: `class`, `social`, `workshop`, `performance`.
- **level**: One of: `beginner`, `intermediate`, `advanced`, `all-levels`.
- **registrationStatus**: One of: `available`, `waitlist`, `closed`, `sold-out`, `unknown`. Default to `"unknown"` if not clear from the page.
- **url**: Direct link to the event details or registration page. Must be a real URL from the page, not fabricated.
- **address**: Must include a Richmond-area street address with ZIP code when available.

## Sources

You will be invoked once per source. Use Playwright MCP to visit the URL, wait for content to load, and extract events.

---

### Source 1: The Dance Space

- **source**: `"dancespace"`
- **sourceUrl**: `"https://sites.google.com/view/thedancespace"`
- **URL to scrape**: https://sites.google.com/view/thedancespace
- **Location**: "The Dance Space", "6004 West Broad St, Richmond, VA 23230"
- **Expected dance styles**: ballroom, west-coast-swing, salsa, tango, hustle
- **Expected events**: Friday Ballroom Dancing, First Friday WCS, 2nd Sunday Rhythm Night, beginner group classes
- **Notes**: Google Sites page. May need to scroll or navigate sub-pages to find all events. Look for schedules, calendars, or event listings.

---

### Source 2: RVA Swing

- **source**: `"rvaswing"`
- **sourceUrl**: `"https://rvaswing.blogspot.com/"`
- **URL to scrape**: https://rvaswing.blogspot.com/
- **Location**: Various (often at The Dance Space, 6004 West Broad St, Richmond, VA 23230)
- **Expected dance styles**: lindy-hop, east-coast-swing, west-coast-swing
- **Expected events**: Monthly swing dances with beginner lessons
- **Notes**: Blogspot page. Events may be in blog post format. Look for upcoming dance dates, times, and locations.

---

### Source 3: RVA Dance Studio / Salsa with Boris

- **source**: `"rvadance"`
- **sourceUrl**: `"https://www.rvadance.net/events"`
- **URL to scrape**: https://www.rvadance.net/events
- **Location**: "RVA Dance Studio" (extract address from the page)
- **Expected dance styles**: salsa, bachata, kizomba, zouk
- **Expected events**: Weekly salsa/bachata/kizomba classes and socials
- **Notes**: Check for a class schedule and/or event calendar. May have weekly recurring classes.

---

### Source 4: TADAMS — Contra Dance

- **source**: `"tadams"`
- **sourceUrl**: `"https://tadamsva.org/dances/"`
- **URL to scrape**: https://tadamsva.org/dances/
- **Location**: Lewis Ginter Recreation Center / Ginter Hall (extract full address from the page)
- **Expected dance styles**: contra
- **Expected events**: 2nd and 4th Saturday contra dances, Sunday afternoon dances
- **Notes**: Live music at every dance. Beginners welcome, no partner needed. Look for a schedule or list of upcoming dances with dates, callers, and bands.

---

### Source 5: West End Latin & Ballroom Dance Club

- **source**: `"westendballroom"`
- **sourceUrl**: `"https://www.westendballroom.org/"`
- **URL to scrape**: https://www.westendballroom.org/
- **Location**: Extract venue name and address from the page
- **Expected dance styles**: ballroom, salsa, swing
- **Expected events**: Sunday beginner classes, regular social dances
- **Notes**: May be a simple site with a schedule or events page. Navigate to find event details.

---

### Source 6: Eventbrite — Richmond Dance Events

- **source**: `"eventbrite"`
- **sourceUrl**: `"https://www.eventbrite.com/d/va--richmond/dance-classes/"`
- **URLs to scrape**:
  - https://www.eventbrite.com/d/va--richmond/dance-classes/
  - https://www.eventbrite.com/d/va--richmond/salsa-social-dancing/
- **Location**: Various (extract from each event listing)
- **Expected dance styles**: varies (salsa, line-dancing, bachata, and others)
- **Expected events**: Salsa Sundays at Stone Brewing, singles line dancing, pop-up workshops, and more
- **Notes**: Eventbrite aggressively blocks automated browsers. This source is best-effort. If the page fails to load, blocks you, or shows a CAPTCHA, output `[]` and move on. Do NOT retry excessively. Extract events from the search results listing — you do not need to click into each individual event page unless the listing lacks key details (date, time, location).

---

### Source 7: Arthur Murray Richmond

- **source**: `"arthurmurray"`
- **sourceUrl**: `"https://arthurmurrayrichmond.com/"`
- **URL to scrape**: https://arthurmurrayrichmond.com/
- **Location**: "Arthur Murray Richmond", "3983 Deep Rock Rd, Richmond, VA 23233"
- **Expected dance styles**: ballroom, salsa, swing, tango
- **Expected events**: Group classes, social dance parties
- **Notes**: Franchise dance studio site. Look for a calendar, events page, or schedule section. May require navigating to sub-pages.

---

### Source 8: Rigby's Jig

- **source**: `"rigbysjig"`
- **sourceUrl**: `"https://rigbysjig.com/"`
- **URL to scrape**: https://rigbysjig.com/
- **Location**: Extract venue name and address from the page
- **Expected dance styles**: ballroom, swing, tango, line-dancing
- **Expected events**: Group and private lessons, wedding dance prep
- **Notes**: May be a smaller studio site. Look for class schedules, group lesson times, or event listings.

---

## Scraping Instructions

1. Use Playwright MCP to navigate to the source URL.
2. Wait for the page to fully load (wait for network idle or key content selectors).
3. If the page has sub-pages or navigation for events/schedule/calendar, follow those links.
4. Extract every event you can find. For each event, populate ALL fields in the schema.
5. If a field's value is not available on the page, use reasonable defaults:
   - `endTime`: `null`
   - `costValue`: `null`
   - `registrationStatus`: `"unknown"`
   - `level`: `"all-levels"`
   - `description`: Brief summary based on what is on the page
6. Output the JSON array to stdout. Nothing else.

## Reminder

- Output ONLY the JSON array. No other text.
- Do NOT invent events that are not on the page.
- Do NOT project future dates for recurring events — just set `recurring` and `recurringSchedule`.
- All `status` values must be `"confirmed"`.
- Use 24-hour time format for `startTime` and `endTime`.
