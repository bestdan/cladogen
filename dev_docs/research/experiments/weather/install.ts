import {
  type Binding,
  propose,
  type Publication,
  type Requirement,
  validate,
} from '../../../../src';
type Transport = (request: ReturnType<typeof validate>['request']) => unknown;
// Independent, single-result trials always start with the shipped prior.
export function install(c: Requirement, original: Publication, shipped: Binding, send: Transport) {
  const setup = validate(c, original, new Map(), shipped);
  const value = setup.decode(send(setup.request))[c.outputs[0].name];
  return {
    value,
    match(current: Publication) {
      const prior = current.info.title === original.info.title ? setup.identities : new Map();
      const binding = propose(c, current, prior);
      const { proof } = validate(c, current, prior, binding);
      return {
        binding,
        proof,
        execute(proposal: Binding, transport: Transport) {
          const checked = validate(c, current, prior, proposal);
          return checked.decode(transport(checked.request))[c.outputs[0].name];
        },
      };
    },
  };
}
