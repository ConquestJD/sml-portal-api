import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

/**
 * Formato permitido:
 *  - Empieza y termina con letra o dígito en minúscula.
 *  - Puede contener letras minúsculas, dígitos, punto, guion bajo o guion medio en el medio.
 */
export const USERNAME_REGEX = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;

/** Normaliza username: lowercase y trim. */
export function normalizeUsername(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Normaliza email: lowercase y trim (útil para login case-insensitive). */
export function normalizeEmail(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isValidUsername(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length < USERNAME_MIN_LENGTH || value.length > USERNAME_MAX_LENGTH) return false;
  return USERNAME_REGEX.test(value);
}

/** Decorador class-validator: valida regex + longitud (3..30). Requiere que el valor ya venga en minúsculas. */
export function IsUsername(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isUsername',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          return isValidUsername(value);
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be ${USERNAME_MIN_LENGTH}-${USERNAME_MAX_LENGTH} lowercase chars, start/end with letter or digit, and only contain [a-z0-9._-]`;
        },
      },
    });
  };
}
