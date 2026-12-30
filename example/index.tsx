import { type AsyncProvider, ReadError, session } from 'cladogen';
import { registerRootComponent } from 'expo';
import { useEffect, useState } from 'react';
import { Button, Text, View } from 'react-native';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';

function simulatedWeather(): AsyncProvider {
  let requests = 0;
  return {
    // This local download finishes on its own timer. A network download needs its own timeout.
    discover: () => new Promise(resolve => setTimeout(() => resolve(original), 400)),
    async dispatch() {
      const request = ++requests;
      await new Promise<void>(resolve => setTimeout(() => resolve(), 600));
      if (request === 1) throw new Error('Simulated weather service failure');
      return { contractVersion: 'v1', body: { observed: { rain: 11 + request } } };
    },
  };
}

type Reading = { status: 'loading' } | { status: 'success' | 'failure'; message: string };

function Weather() {
  const [client] = useState(() => session());
  const [source] = useState(simulatedWeather);
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState<Reading>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function read() {
      try {
        const { amount } = await client.readAsync('A', source, requirement, { signal });
        if (!signal.aborted) setReading({ status: 'success', message: `${amount} mm of rain` });
      } catch (error) {
        if (signal.aborted) return;
        const message = error instanceof ReadError
          ? 'Could not read the rainfall.'
          : 'Something went wrong.';
        setReading({ status: 'failure', message });
      }
    }

    void read();
    return () => controller.abort();
  }, [attempt, client, source]);

  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
      <Text>S17 · Simulated hourly rainfall</Text>
      <Text>{reading.status === 'loading' ? 'Reading rainfall…' : reading.message}</Text>
      <Button
        title={reading.status === 'failure' ? 'Try again' : 'Read observation'}
        disabled={reading.status === 'loading'}
        onPress={() => {
          setReading({ status: 'loading' });
          setAttempt(previous => previous + 1);
        }}
      />
    </View>
  );
}
registerRootComponent(Weather);
