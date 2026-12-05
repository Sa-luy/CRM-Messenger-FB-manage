import { Column, Entity, PrimaryColumn, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export type RatingKind = 'AUTO' | 'MANUAL';

/**
 * spec: FR-6.8 — one staff-rating criterion, defined by the admin.
 * AUTO: points from a measured metric — linear from `floor` (0 points) to `target` (full points);
 *       target < floor means "lower is better" (e.g. reply time).
 * MANUAL: the manager gives 0…maxPoints per person per month.
 */
@Entity('rating_criteria')
export class RatingCriterion {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() name: string;
  @Column({ type: 'text', nullable: true }) description: string | null;
  @Column({ type: 'varchar' }) kind: RatingKind;
  @Column({ type: 'varchar', nullable: true }) metric: string | null;
  @Column({ type: 'float', default: 10 }) maxPoints: number;
  @Column({ type: 'float', nullable: true }) target: number | null;
  @Column({ type: 'float', nullable: true }) floor: number | null;
  @Column({ default: 0 }) sort: number;
  @Column({ default: true }) active: boolean;
}

/** A manager's manual points for one person, one criterion, one month ('YYYY-MM'). */
@Entity('rating_scores')
export class RatingScore {
  @PrimaryColumn() month: string;
  @PrimaryColumn() userId: string;
  @PrimaryColumn() criterionId: string;
  @Column({ type: 'float' }) points: number;
  @Column({ type: 'text', nullable: true }) note: string | null;
  @Column({ type: 'varchar', nullable: true }) byUserId: string | null;
  @UpdateDateColumn() updatedAt: Date;
}
