import { offline, session } from 'cladogen';
import { registerRootComponent } from 'expo';
import { useState } from 'react';
import { Button, Text, View } from 'react-native';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';

function Weather() {
  const [client] = useState(() => session());
  const [source] = useState(() => {
    let rain = 12;
    return offline(() => original, () => ({ observed: { rain: ++rain } }));
  });
  const [result, setResult] = useState('Ready');
  function read() {
    const { amount } = client.read('A', source, requirement);
    setResult(`${amount} mm · ${client.counts.hits} binding hits`);
  }
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
      <Text>S17 · Simulated hourly rainfall</Text>
      <Text>{result}</Text>
      <Button title="Read observation" onPress={read} />
    </View>
  );
}
registerRootComponent(Weather);
