import {
  cancelTrainingSchema,
  createTeamSchema,
  createTeamSeasonSchema,
  createTrainingSchema,
  idParamSchema,
  teamAttendanceEntriesSchema,
  teamCandidateQuerySchema,
  teamListQuerySchema,
  teamRolloverSchema,
  teamRosterAddSchema,
  teamStaffInputSchema,
  trainingAvailabilitySchema,
  trainingListQuerySchema,
  updateTeamSchema,
  updateTeamSeasonSchema,
  updateTrainingSchema,
  type TeamCandidateQuery,
  type TeamListQuery,
  type TrainingListQuery,
} from '@memberadmin/contracts';
import {
  addPlayer,
  answerTraining,
  archiveTeam,
  cancelTraining,
  createSeason,
  createTeam,
  createTraining,
  exportAttendanceCsv,
  getAttendanceSheet,
  getOverview,
  getTeam,
  listSeasons,
  listTeams,
  listTrainings,
  removePlayer,
  removeTeamStaff,
  restoreTeam,
  rolloverTeam,
  saveAttendance,
  searchCandidates,
  setTeamStaff,
  updateSeason,
  updateTeam,
  updateTraining,
} from '@memberadmin/core';
import { Router } from 'express';
import { z } from 'zod';
import { handler, requireContext } from '../http/types';
import { requireAuth } from '../middleware/auth';
import { query, validateBody, validateParams, validateQuery } from '../middleware/validate';

const memberParams = idParamSchema.extend({ memberId: z.string().uuid() });
const trainingParams = idParamSchema.extend({ trainingId: z.string().uuid() });

/**
 * Teams. Authorisation is per team and lives in the service (a trainer manages
 * the teams they train), so these routes only require a session.
 */
export function teamRoutes(): Router {
  const router = Router();
  router.use(requireAuth());

  // --- seasons (before `/:id`) ---
  router.get(
    '/seasons',
    handler(async (req, res) => {
      res.json({ items: await listSeasons(requireContext(req).ctx) });
    }),
  );
  router.post(
    '/seasons',
    validateBody(createTeamSeasonSchema),
    handler(async (req, res) => {
      res.status(201).json(await createSeason(requireContext(req).ctx, req.body));
    }),
  );
  router.patch(
    '/seasons/:id',
    validateParams(idParamSchema),
    validateBody(updateTeamSeasonSchema),
    handler(async (req, res) => {
      res.json(await updateSeason(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  // --- teams ---
  router.get(
    '/',
    validateQuery(teamListQuerySchema),
    handler(async (req, res) => {
      res.json({ items: await listTeams(requireContext(req).ctx, query<TeamListQuery>(req)) });
    }),
  );
  router.post(
    '/',
    validateBody(createTeamSchema),
    handler(async (req, res) => {
      res.status(201).json(await createTeam(requireContext(req).ctx, req.body));
    }),
  );
  router.get(
    '/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getTeam(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.patch(
    '/:id',
    validateParams(idParamSchema),
    validateBody(updateTeamSchema),
    handler(async (req, res) => {
      res.json(await updateTeam(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );
  router.delete(
    '/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await archiveTeam(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );
  router.post(
    '/:id/restore',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await restoreTeam(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );
  router.post(
    '/:id/rollover',
    validateParams(idParamSchema),
    validateBody(teamRolloverSchema),
    handler(async (req, res) => {
      res.status(201).json(await rolloverTeam(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );

  // --- staff and roster ---
  router.put(
    '/:id/staff/:memberId',
    validateParams(memberParams),
    validateBody(teamStaffInputSchema),
    handler(async (req, res) => {
      await setTeamStaff(
        requireContext(req).ctx,
        req.params.id!,
        req.params.memberId!,
        req.body.role,
      );
      res.status(204).end();
    }),
  );
  router.delete(
    '/:id/staff/:memberId',
    validateParams(memberParams),
    handler(async (req, res) => {
      await removeTeamStaff(requireContext(req).ctx, req.params.id!, req.params.memberId!);
      res.status(204).end();
    }),
  );
  router.get(
    '/:id/candidates',
    validateParams(idParamSchema),
    validateQuery(teamCandidateQuerySchema),
    handler(async (req, res) => {
      const { q } = query<TeamCandidateQuery>(req);
      res.json({ items: await searchCandidates(requireContext(req).ctx, req.params.id!, q) });
    }),
  );
  router.post(
    '/:id/roster',
    validateParams(idParamSchema),
    validateBody(teamRosterAddSchema),
    handler(async (req, res) => {
      await addPlayer(requireContext(req).ctx, req.params.id!, req.body.memberId);
      res.status(204).end();
    }),
  );
  router.delete(
    '/:id/roster/:memberId',
    validateParams(memberParams),
    handler(async (req, res) => {
      await removePlayer(requireContext(req).ctx, req.params.id!, req.params.memberId!);
      res.status(204).end();
    }),
  );

  // --- trainings ---
  router.get(
    '/:id/trainings',
    validateParams(idParamSchema),
    validateQuery(trainingListQuerySchema),
    handler(async (req, res) => {
      res.json({
        items: await listTrainings(
          requireContext(req).ctx,
          req.params.id!,
          query<TrainingListQuery>(req),
        ),
      });
    }),
  );
  router.post(
    '/:id/trainings',
    validateParams(idParamSchema),
    validateBody(createTrainingSchema),
    handler(async (req, res) => {
      res.status(201).json(await createTraining(requireContext(req).ctx, req.params.id!, req.body));
    }),
  );
  router.patch(
    '/:id/trainings/:trainingId',
    validateParams(trainingParams),
    validateBody(updateTrainingSchema),
    handler(async (req, res) => {
      res.json(
        await updateTraining(
          requireContext(req).ctx,
          req.params.id!,
          req.params.trainingId!,
          req.body,
        ),
      );
    }),
  );
  router.post(
    '/:id/trainings/:trainingId/cancel',
    validateParams(trainingParams),
    validateBody(cancelTrainingSchema),
    handler(async (req, res) => {
      await cancelTraining(
        requireContext(req).ctx,
        req.params.id!,
        req.params.trainingId!,
        req.body,
      );
      res.status(204).end();
    }),
  );
  router.put(
    '/:id/trainings/:trainingId/availability',
    validateParams(trainingParams),
    validateBody(trainingAvailabilitySchema),
    handler(async (req, res) => {
      await answerTraining(
        requireContext(req).ctx,
        req.params.id!,
        req.params.trainingId!,
        req.body,
      );
      res.status(204).end();
    }),
  );
  router.get(
    '/:id/trainings/:trainingId/attendance',
    validateParams(trainingParams),
    handler(async (req, res) => {
      res.json(
        await getAttendanceSheet(requireContext(req).ctx, req.params.id!, req.params.trainingId!),
      );
    }),
  );
  router.put(
    '/:id/trainings/:trainingId/attendance',
    validateParams(trainingParams),
    validateBody(teamAttendanceEntriesSchema),
    handler(async (req, res) => {
      await saveAttendance(
        requireContext(req).ctx,
        req.params.id!,
        req.params.trainingId!,
        req.body,
      );
      res.status(204).end();
    }),
  );

  // --- season overview ---
  router.get(
    '/:id/overview',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      res.json(await getOverview(requireContext(req).ctx, req.params.id!));
    }),
  );
  router.get(
    '/:id/attendance.csv',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const csv = await exportAttendanceCsv(requireContext(req).ctx, req.params.id!);
      res
        .type('text/csv; charset=utf-8')
        .set('Content-Disposition', 'attachment; filename="attendance.csv"')
        // Byte-order mark so Excel opens the UTF-8 file with accents intact.
        .send(`\uFEFF${csv}`);
    }),
  );

  return router;
}
