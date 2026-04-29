import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  Matches,
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

export const SCHEDULE_DAYS = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const;

export type ScheduleDay = (typeof SCHEDULE_DAYS)[number];

const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export class ScheduleSlotDto {
  @ApiProperty({ enum: SCHEDULE_DAYS, example: 'Lunes' })
  @IsIn(SCHEDULE_DAYS as unknown as string[])
  day!: ScheduleDay;

  @ApiProperty({ example: '08:00', description: 'Hora de inicio (HH:mm)' })
  @Matches(HH_MM_REGEX, { message: 'startTime must be in HH:mm format (00:00 - 23:59)' })
  startTime!: string;

  @ApiProperty({ example: '09:30', description: 'Hora de fin (HH:mm)' })
  @Matches(HH_MM_REGEX, { message: 'endTime must be in HH:mm format (00:00 - 23:59)' })
  endTime!: string;
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Valida las reglas de negocio de un arreglo de ScheduleSlot:
 *  - startTime < endTime para cada bloque
 *  - los bloques de un mismo día no deben traslaparse
 */
export function IsValidSchedule(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isValidSchedule',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (value === undefined || value === null) return true;
          if (!Array.isArray(value)) return false;

          const slots = value as ScheduleSlotDto[];

          for (const slot of slots) {
            if (
              !slot ||
              typeof slot.day !== 'string' ||
              typeof slot.startTime !== 'string' ||
              typeof slot.endTime !== 'string'
            ) {
              return false;
            }
            if (toMinutes(slot.startTime) >= toMinutes(slot.endTime)) {
              return false;
            }
          }

          const byDay = new Map<string, Array<{ start: number; end: number }>>();
          for (const slot of slots) {
            const list = byDay.get(slot.day) ?? [];
            list.push({ start: toMinutes(slot.startTime), end: toMinutes(slot.endTime) });
            byDay.set(slot.day, list);
          }

          for (const ranges of byDay.values()) {
            ranges.sort((a, b) => a.start - b.start);
            for (let i = 1; i < ranges.length; i++) {
              if (ranges[i].start < ranges[i - 1].end) {
                return false;
              }
            }
          }

          return true;
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} has invalid slots: startTime must be < endTime and slots in the same day cannot overlap`;
        },
      },
    });
  };
}
