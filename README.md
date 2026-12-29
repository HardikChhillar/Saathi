# Saathi

A private job-search helper that runs on this Mac. It finds jobs, and you apply yourself.

Job searching repeats the same collecting and tailoring many times. Saathi does the collecting and drafting, and leaves sending to you.

![Today view](docs/screenshot.png)

    npm start     # then open http://127.0.0.1:4310
    npm test

Needs Node 24 or newer, and `python3 -m pip install reportlab` for the PDF. Ollama with `qwen2.5:3b` is optional.

- **Jobs:** AI, ML and forward deployed roles from company job boards (`companies.json`), Y Combinator, Hacker News, Himalayas and Remotive. Checked once a day while Saathi is running. The score uses the job title, location and experience asked for. It does not read your resume yet.
- **Applications:** status, resume used, next step and replies. A pasted reply gets a suggested status, which you confirm. "Download for Excel" exports a CSV.
- **Prepare:** fills five columns for a job: tailored resume, first message, follow-up, people to contact, and interview prep with a mock interview. You check and send everything yourself.
- **Today:** what is due, new matching jobs, and your LinkedIn plan.
- **LinkedIn tab:** ten tools built on the `li-*` skills. Six work on this Mac. Comments, replies, reusing content and carousels need Claude. You paste and post everything yourself.
- **Jobs on LinkedIn:** it bans scraping, so add those jobs with "Add an application".

Your data is in `data/saathi.db`, which git ignores. Copy that file to back it up.

To follow another company, add the name from its job board address to `companies.json`, for example `jobs.ashbyhq.com/NAME`.

## How Prepare works
- **This Mac (the default):** no AI service is called. Code picks the parts of your resume that fit, keeps your exact wording, fills message templates, and reads the company's public pages. The local model only suggests practice questions. The internet is still used for job lists and company websites.
- **Claude (your choice, in "Written by"):** better writing and a wider search for people. It uses your Claude Code login, counts towards your plan, and sends your resume and the job post to Anthropic. Saathi never switches to it by itself.
- `data/resume.json` is your master resume. Edit it there. Saathi may reorder and reword it, but refuses new numbers, and tools named in the job post that your resume does not have. Still read every PDF before sending.
- Contacts come from public pages. "Confirmed" means the name was found on the linked page. Saathi never guesses email addresses.

## Limitations
- The match score does not read your resume.
- The fact check compares numbers and tool names, not meaning, so read every draft.
- LinkedIn jobs are added by hand.
- No sign-in; it listens only on this computer.

## Credits
The `li-*` skills in `.claude/skills` are by Jake Schincariol, MIT licence, copied unchanged. Open Claude Code in this folder to use them directly, for example `/li-post`.
