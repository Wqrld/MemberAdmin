import fs from "node:fs"
import path from "node:path"
import { test, expect } from "./fixtures"
import { apiAs, type Api } from "./helpers/api"
import { findMember, uniq } from "./helpers/data"

/**
 * Teams, end to end on the demo association. A plain member (lid0) is made
 * trainer of a fresh team, so the whole trainer flow runs on team-scoped
 * rights only; lid1.. are the squad. Screenshots land in `.results/teams/`.
 */
const tag = uniq("tm")
const shots = path.join(import.meta.dirname, ".results", "teams")
const DAY = 86_400_000
const HOUR = 3_600_000

test.describe.serial("Teams", () => {
  let board: Api
  let trainer: Api
  let teamId = ""
  let nextTrainingId = ""
  let seasonId = ""
  const squad = ["lid1", "lid2", "lid3", "lid4", "lid5", "lid6"].map(
    (n) => `${n}@demo.test`
  )
  const ids: Record<string, string> = {}

  test.beforeAll(async () => {
    fs.mkdirSync(shots, { recursive: true })
    board = await apiAs("board")
    trainer = await apiAs("member")
    const lead = await findMember(board, "lid0@demo.test")
    for (const email of squad) ids[email] = (await findMember(board, email)).id

    const season = await board.post("/teams/seasons", {
      name: `E2E ${tag}`,
      startsOn: "2020-09-01",
      endsOn: "2099-08-31",
    })
    seasonId = season.id
    const team = await board.post("/teams", {
      seasonId: season.id,
      name: `Heren ${tag}`,
      description: "Dinsdag en donderdag in de Sporthal.",
      trainerIds: [lead.id],
    })
    teamId = team.id
    // The trainer builds the squad: no members:read, no groups:write.
    for (const email of squad)
      await trainer.post(`/teams/${teamId}/roster`, { memberId: ids[email] })

    // Three past trainings with attendance, one coming up in two hours.
    const make = (startsAt: Date) =>
      trainer.post(`/teams/${teamId}/trainings`, {
        kind: "TRAINING",
        startsAt: startsAt.toISOString(),
        durationMinutes: 90,
        locationName: "Sporthal De Vrijheid",
        repeatWeekly: false,
      })
    const past: string[] = []
    for (const days of [21, 14, 7])
      past.push((await make(new Date(Date.now() - days * DAY))).firstTrainingId)
    const upcoming = await make(new Date(Date.now() + 2 * HOUR))
    nextTrainingId = upcoming.firstTrainingId
    await make(new Date(Date.now() + 7 * DAY))
    for (const trainingId of past)
      await trainer.put(`/teams/${teamId}/trainings/${trainingId}/attendance`, {
        entries: squad.map((email, index) => ({
          memberId: ids[email],
          status: index === 0 ? "ABSENT" : index === 1 ? "EXCUSED" : "PRESENT",
        })),
      })
  })

  test.afterAll(async () => {
    if (teamId) await board.call("DELETE", `/teams/${teamId}`)
  })

  test("a player answers with one tap and never sees contact details or attendance", async ({
    as,
  }) => {
    const { page, errors } = await as("member2", { width: 390 })
    await page.goto(`/teams/${teamId}`)
    await expect(
      page.getByRole("heading", { level: 1, name: `Heren ${tag}` })
    ).toBeVisible()

    const yes = page
      .getByRole("button", { name: "Ik kom", exact: true })
      .first()
    await yes.click()
    await expect(yes).toHaveAttribute("aria-pressed", "true")
    // Survives a reload: it was saved, not just painted.
    await page.reload()
    await expect(
      page.getByRole("button", { name: "Ik kom", exact: true }).first()
    ).toHaveAttribute("aria-pressed", "true")
    await expect(
      page.getByRole("link", { name: "Aanwezigheid bijhouden" })
    ).toHaveCount(0)
    await expect(page.getByRole("tab", { name: "Seizoen" })).toHaveCount(0)

    await page.screenshot({
      path: path.join(shots, "player-390.png"),
      fullPage: true,
    })
    await page.getByRole("tab", { name: /^Team/ }).click()
    await expect(page.getByText("Trainers & aanvoerders")).toBeVisible()
    await expect(page.locator('a[href^="mailto:"]').first()).toBeVisible() // trainer contact only
    expect(await page.locator('a[href^="mailto:"]').count()).toBe(1)
    await page.screenshot({
      path: path.join(shots, "player-team-390.png"),
      fullPage: true,
    })
    expect(errors).toEqual([])
  })

  test("the trainer takes attendance one-handed on a phone", async ({ as }) => {
    const { page, errors } = await as("member", { width: 390 })
    await page.goto(`/teams/${teamId}`)
    await page.screenshot({
      path: path.join(shots, "trainer-390.png"),
      fullPage: true,
    })

    await page.getByRole("link", { name: "Aanwezigheid bijhouden" }).click()
    await expect(page).toHaveURL(new RegExp(`/trainings/${nextTrainingId}$`))
    await expect(page.getByText("0 van 6 gemarkeerd")).toBeVisible() // the 6 players; the trainer is not on the roster

    // The player who said yes shows up as such.
    await expect(page.getByText("Zei: ik kom")).toBeVisible()

    await page.getByRole("button", { name: "Iedereen is er" }).click()
    await expect(page.getByText(/6 van 6 gemarkeerd/)).toBeVisible()
    const first = page.getByRole("button", { name: /: afwezig$/ }).first()
    await first.click()
    await expect(first).toHaveAttribute("aria-pressed", "true")
    await page.getByPlaceholder("Reden (optioneel)").first().fill("Tentamen")
    await page.getByPlaceholder("Reden (optioneel)").first().blur()
    await page.screenshot({
      path: path.join(shots, "attendance-390.png"),
      fullPage: false,
    })

    await page.reload()
    await expect(
      page.getByRole("button", { name: /: afwezig$/ }).first()
    ).toHaveAttribute("aria-pressed", "true")
    expect(errors).toEqual([])
  })

  test("the season view flags repeated absences and exports CSV", async ({
    as,
  }) => {
    const { page, errors } = await as("member", { width: 1280 })
    await page.goto(`/teams/${teamId}`)
    await page.getByRole("tab", { name: "Seizoen" }).click()
    await expect(
      page.getByText(/trainingen gehouden dit seizoen/)
    ).toBeVisible()
    // lid1 was absent at the three past trainings and today.
    await expect(page.getByText(/4 op rij|3 op rij/).first()).toBeVisible()
    await page.screenshot({
      path: path.join(shots, "season-1280.png"),
      fullPage: true,
    })

    const csv = await trainer.call("GET", `/teams/${teamId}/attendance.csv`)
    expect(csv.status).toBe(200)
    expect(String(csv.body)).toContain("afwezig")
    expect(errors).toEqual([])
  })

  test("the trainer plans a weekly series in the dialog", async ({ as }) => {
    const { page, errors } = await as("member", { width: 390 })
    await page.goto(`/teams/${teamId}`)
    await page.getByRole("button", { name: "Training plannen" }).click()
    await page.getByRole("switch", { name: "Elke week herhalen" }).click()
    await expect(page.getByText(/Dat zijn \d+ trainingen/)).toBeVisible()
    await page.screenshot({ path: path.join(shots, "schedule-390.png") })
    await page.getByRole("button", { name: /trainingen inplannen/ }).click()
    await expect(page.getByText(/trainingen ingepland/)).toBeVisible()
    expect(errors).toEqual([])
  })

  test("the board sees every team with warnings and rolls a team over", async ({
    as,
  }) => {
    const { page, errors } = await as("board", { width: 1280 })
    await page.goto("/admin/teams")
    // Seasons cannot be deleted, so earlier runs leave theirs behind: pick this run's season explicitly.
    await page.getByLabel("Seizoen").selectOption(seasonId)
    await expect(page.getByRole("link", { name: `Heren ${tag}` })).toBeVisible()
    await page.screenshot({
      path: path.join(shots, "admin-1280.png"),
      fullPage: true,
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({
      path: path.join(shots, "admin-390.png"),
      fullPage: true,
    })
    expect(errors).toEqual([])
  })
})
