export const requirement = {
  allowedProviders: ['A', 'B'],
  operation: 'Hourly precipitation',
  inputs: {
    station: { label: 'Station', type: 'string', value: 'S17' },
    start: {
      label: 'Interval start',
      type: 'string',
      format: 'date-time',
      value: '2030-05-10T08:00:00Z',
    },
    end: {
      label: 'Interval end',
      type: 'string',
      format: 'date-time',
      value: '2030-05-10T09:00:00Z',
    },
  },
  mediaType: 'application/json',
  outputs: [{
    name: 'amount',
    label: 'Precipitation amount',
    scope: 'Observed',
    type: 'number',
    unit: 'mm',
  }],
};
