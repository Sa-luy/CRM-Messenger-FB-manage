import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('labels')
export class Label {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ unique: true }) name: string;
  @Column({ default: '#64748b' }) color: string;
  /** System labels (Đủ thông tin, Trả lời quảng cáo, Khách mới) cannot be deleted or renamed. */
  @Column({ default: false }) system: boolean;
}
