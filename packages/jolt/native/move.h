// How far a character gets. Jolt's own `CharacterVirtual` climbs steps that are higher than it is told to, because it
// measures how far the round end rises and not how high the edge is. This one looks at the edge.
#pragma once

struct Near { bool any = false; Vec3 normal = Vec3::sZero(), point = Vec3::sZero(); BodyID body; };
/// What is within `reach` of a shape and under it. The flattest one, and the smaller id of two that are as flat.
static Near under(World *w, const Shape *shape, Mat44Arg middle, Vec3Arg up, float reach) {
	struct Flattest final : CollideShapeCollector {
		Near best;
		World *w;
		const Shape *shape;
		Mat44 middle;
		Vec3 up;
		float flat = 1e-3f;
		void AddHit(const CollideShapeResult &hit) override {
			CollideShapeResult r = hit;
			if (w->flat) flatten(r, Leaf(shape, r.mSubShapeID1, Vec3::sZero(), middle.GetQuaternion()), Leaf(w->body(r.mBodyID2.GetIndexAndSequenceNumber()), r.mSubShapeID2, middle.GetTranslation()));
			Vec3 normal = -r.mPenetrationAxis.NormalizedOr(up);
			float c = normal.Dot(up);
			if (c < flat || (c == flat && best.any && !(r.mBodyID2 < best.body))) return;
			flat = c;
			best = { true, normal, r.mContactPointOn2, r.mBodyID2 };
		}
	} flattest;
	flattest.w = w;
	flattest.shape = shape;
	flattest.middle = middle;
	flattest.up = up;

	CollideShapeSettings s;
	s.mBackFaceMode = EBackFaceMode::CollideWithBackFaces;
	s.mActiveEdgeMode = EActiveEdgeMode::CollideWithAll;
	s.mMaxSeparationDistance = reach;
	RVec3 base = middle.GetTranslation();
	w->system.GetNarrowPhaseQueryNoLock().CollideShape(shape, Vec3::sOne(), middle, s, base, flattest, {}, {}, ask);
	flattest.best.point += base;
	return flattest.best;
}

struct Mover {
	World *w;
	const Shape *shape;
	Mat44 middle;
	Vec3 up;
	float offset, climb, slip, height, width;
	bool stepsDynamic;
	Vec3 gone = Vec3::sZero();
	std::vector<Sweep> met;

	Mat44 at(Vec3Arg by) const { return middle.PostTranslated(by); }
	Sweep look(Vec3Arg from, Vec3Arg way, float length) const { return sweep(w, shape, at(from), way, length, true, offset); }
	/// The lowest point of the shape from a place, along `up`.
	float bottom(Vec3Arg from) const {
		AABox box = shape->GetWorldSpaceBounds(Mat44::sRotation(Quat::sFromTo(up, Vec3::sAxisY())) * at(from), Vec3::sOne());
		return box.mMin.GetY();
	}

	/// Up, along and down again. It has to be clear for the width of the step, and what it lands on may not be too high.
	bool step(const Sweep &wall, Vec3 &left) {
		if (height <= 0 || (!stepsDynamic && w->of(wall.body).kind == Dynamic)) return false;
		Vec3 along = left - up * left.Dot(up);
		float far = along.Length();
		if (far < 1e-6f || along.Dot(wall.normal) >= 0) return false;
		Vec3 way = along / far;
		float lift = height + offset;
		Sweep above = look(gone, up, lift);
		if (above.hit) lift = min(lift, above.room);
		if (lift < 1e-4f) return false;
		bool dynamic = ask.dynamic;
		ask.dynamic = stepsDynamic;
		bool climbed = land(way, far, lift, left);
		ask.dynamic = dynamic;
		return climbed;
	}
	bool land(Vec3Arg way, float far, float lift, Vec3 &left) {
		Vec3 high = gone + up * lift;
		Sweep ahead = look(high, way, width);
		if (ahead.hit && ahead.room < width) return false;
		Sweep top = look(high + way * width, -up, lift);
		if (!top.hit || top.normal.Dot(up) < climb) return false;
		// The floor that it stands on is its gap below it.
		if (top.point.Dot(up) - (bottom(gone) - offset) > height + 1e-3f) return false;
		float rise = lift - min(lift, top.room), go = min(far, width);
		// Where it stops there may be something higher than where it lands.
		Sweep here = look(high + way * go, -up, lift);
		if (here.hit && lift - here.room > rise + 1e-4f) return false;
		gone += up * rise + way * go;
		left -= way * go;
		left -= up * min(0.0f, left.Dot(up));
		return true;
	}

	void go(Vec3 left, bool slide) {
		std::vector<Vec3> planes;
		for (int i = 0; i < 16; i++) {
			float length = left.Length();
			if (length < 1e-6f) return;
			Vec3 way = left / length;
			Sweep hit = look(gone, way, length);
			float far = hit.hit ? hit.room : length;
			if (far >= length) { gone += left; return; }
			gone += way * far;
			left -= way * far;
			met.push_back(hit);
			Vec3 n = hit.normal;
			float c = n.Dot(up), rise = left.Dot(up);
			Vec3 along = left - up * rise;
			if (c >= 0 && c < climb && step(hit, left)) { planes.clear(); if (!slide) return; continue; }
			if (!slide) return;
			if (c >= climb) {
				// The ground takes the fall, and it only slips on ground that is steeper than it may stand on.
				if (rise < 0 && c >= slip) left = along;
			} else if (c > 1e-3f) {
				// Too steep to walk up, so it is a wall to the way along it. The fall goes on down.
				Vec3 wall = (n - up * c).Normalized();
				left = along - wall * min(0.0f, along.Dot(wall)) + up * rise;
			}
			left -= n * min(0.0f, left.Dot(n));
			// In a corner it can go only along the edge, and out of three planes nowhere.
			for (const Vec3 &other : planes) {
				if (left.Dot(other) >= -1e-6f * length) continue;
				Vec3 edge = n.Cross(other);
				if (edge.LengthSq() < 1e-8f) return;
				edge = edge.Normalized();
				left = edge * left.Dot(edge);
				for (const Vec3 &third : planes) if (left.Dot(third) < -1e-4f * length) return;
				if (c < climb && other.Dot(up) < climb && left.Dot(up) > max(0.0f, rise)) return;
			}
			planes.push_back(n);
		}
	}
};

/// Desired way, up, gap, snap, height and width of a step, cosines of the steepest slope to climb and to stand on, and the
/// substeps of a tick. Flags: 1 slide, 2 step on dynamic bodies. Writes the way, whether it stands, and the hits.
API int move(World *w, uint32 id, uint32 flags) {
	Reader r;
	const Body &body = w->body(id);
	Mover m;
	m.w = w;
	m.shape = body.GetShape();
	m.middle = body.GetCenterOfMassTransform();
	Vec3 wanted = r.v();
	m.up = r.v();
	m.offset = r.f();
	float snap = r.f();
	m.height = r.f();
	m.width = r.f();
	m.climb = r.f() - 1e-4f;
	m.slip = r.f() - 1e-4f;
	float tick = r.f() * w->system.mPreviousStepDeltaTime;
	m.stepsDynamic = flags & 2;
	ask.world = w;
	const float near = m.offset + 0.05f;

	Near ground = under(w, m.shape, m.middle, m.up, near);
	m.go(wanted, flags & 1);
	// What it stands on takes it along.
	if (ground.any && w->of(ground.body).kind == Kinematic) {
		Vec3 carry = w->body(nameOf(ground.body)).GetPointVelocity(ground.point) * tick;
		float far = carry.Length();
		if (far > 1e-6f) {
			Vec3 way = carry / far;
			Sweep hit = m.look(m.gone, way, far);
			// The ground itself gets out of the way as fast.
			m.gone += way * (hit.hit && hit.body != ground.body ? min(far, hit.room) : far);
		}
	}
	bool landed = false;
	if (ground.any && snap > 0 && m.gone.Dot(m.up) <= 1e-5f) {
		Sweep floor = m.look(m.gone, -m.up, snap);
		if (floor.hit && floor.normal.Dot(m.up) >= m.climb) {
			m.gone -= m.up * min(snap, floor.room);
			landed = floor.room <= snap;
		}
	}
	// A body that falls comes near the ground before it lands. It stands when it met ground, or when some was near already and it does
	// not fall towards it. What `near` lets it lose down a slope, it gets back at less than this.
	auto falls = [&] {
		const Body &other = w->body(nameOf(ground.body));
		Vec3 theirs = other.IsStatic() ? Vec3::sZero() : other.GetPointVelocity(ground.point);
		return (theirs - body.GetLinearVelocity()).Dot(ground.normal) > 2 * w->unit;
	};
	landed = landed || std::any_of(m.met.begin(), m.met.end(), [&](const Sweep &hit) { return hit.normal.Dot(m.up) >= m.climb; });
	bool stands = (landed || (ground.any && !falls())) && under(w, m.shape, m.at(m.gone), m.up, near).any;
	output.clear();
	put(m.gone);
	put(uint32(stands));
	for (const Sweep &hit : m.met) { put(nameOf(hit.body)); put(hit.normal); put(hit.point); }
	return int(m.met.size());
}
