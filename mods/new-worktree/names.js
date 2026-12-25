const animals = "orca otter marlin dolphin narwhal beluga manta turtle reef shark squid coral seal puffin penguin walrus salmon stingray seahorse starfish octopus jellyfish lobster finch falcon heron albatross pelican sailfish snapper tuna cod herring trout ray anemone".split(" ");

export function freshName(data, dirFor, random = Math.random) {
  const used = new Set([...data.local, ...data.allRemote].map(b => b.name.toLowerCase()));
  const paths = new Set(data.worktrees.map(w => w.path.toLowerCase()));
  const start = Math.floor(random() * animals.length);
  for (let i = 0; ; i++) {
    const n = Math.floor(i / animals.length);
    const name = animals[(start + i) % animals.length] + (n ? "-" + (n + 1) : "");
    if (!used.has(name) && !paths.has(dirFor(name).toLowerCase())) return name;
  }
}
