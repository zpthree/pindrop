export const frequencies = ['live', 'hourly', 'daily', 'off'] as const;
export type Frequency = typeof frequencies[number];
export const labels: Record<Frequency, string> = {
 live: 'Live', hourly: 'Hourly digest', daily: 'Daily digest', off: 'Off'
};
export const events = [
 { kind: 'mention', label: 'Mentions', description: 'When someone tags you in a comment.' },
 { kind: 'assignment', label: 'Assignments', description: 'When someone assigns feedback to you.' }
] as const;
export const personalEvents = [
 ...events,
 { kind: 'newIssue', label: 'New issues', description: 'Get an immediate in-app alert and scheduled email for every new issue across all projects, regardless of assignment.' }
] as const;
export type Kind = typeof personalEvents[number]['kind'];
export type Preferences = Record<typeof events[number]['kind'], Frequency>;
export type Overrides = Record<keyof Preferences, Frequency | 'inherit'> & { newIssue?: Frequency };
export type NotificationSettings = { defaults: Preferences; personal: Overrides };
export const initialDefaults: Preferences = { mention: 'daily', assignment: 'daily' };
export const inherited: Overrides = { mention: 'inherit', assignment: 'inherit', newIssue: 'off' };

export function effectiveFrequency(settings: NotificationSettings, kind: Kind): Frequency {
 if (kind === 'newIssue') return settings.personal.newIssue ?? 'off';
 const choice = settings.personal[kind];
 return choice === 'inherit' ? settings.defaults[kind] : choice;
}
