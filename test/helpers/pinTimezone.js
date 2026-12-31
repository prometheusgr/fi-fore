// Registers mocha hooks that run the enclosing describe block in a fixed zone,
// so date tests don't depend on the machine's zone.
function pinTimezone(zone) {
  let originalTz;

  before(() => {
    originalTz = process.env.TZ;
    process.env.TZ = zone;
  });

  after(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });
}

module.exports = { pinTimezone };
