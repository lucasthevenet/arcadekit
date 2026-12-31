// The part of Jolt that a solver of Arcadekit needs, as plain functions over two buffers of 32-bit words. A caller writes
// to `input` and reads from `output`. Bodies are named by their Jolt id, whose index is the index of the entity.
#include <Jolt/Jolt.h>
#include <Jolt/Core/Factory.h>
#include <Jolt/Core/JobSystemSingleThreaded.h>
#include <Jolt/Core/TempAllocator.h>
#include <Jolt/Physics/Body/BodyCreationSettings.h>
#include <Jolt/Physics/Collision/BroadPhase/BroadPhaseLayerInterfaceTable.h>
#include <Jolt/Physics/Collision/BroadPhase/ObjectVsBroadPhaseLayerFilterTable.h>
#include <Jolt/Physics/Collision/CastResult.h>
#include <Jolt/Physics/Collision/CollidePointResult.h>
#include <Jolt/Physics/Collision/CollideShape.h>
#include <Jolt/Physics/Collision/CollisionDispatch.h>
#include <Jolt/Physics/Collision/GroupFilter.h>
#include <Jolt/Physics/Collision/ObjectLayerPairFilterTable.h>
#include <Jolt/Physics/Collision/RayCast.h>
#include <Jolt/Geometry/RayAABox.h>
#include <Jolt/Physics/Collision/Shape/BoxShape.h>
#include <Jolt/Physics/Collision/Shape/CapsuleShape.h>
#include <Jolt/Physics/Collision/Shape/ConvexHullShape.h>
#include <Jolt/Physics/Collision/Shape/CylinderShape.h>
#include <Jolt/Physics/Collision/Shape/HeightFieldShape.h>
#include <Jolt/Physics/Collision/Shape/MeshShape.h>
#include <Jolt/Physics/Collision/Shape/SphereShape.h>
#include <Jolt/Physics/Collision/Shape/StaticCompoundShape.h>
#include <Jolt/Physics/Collision/Shape/TaperedCylinderShape.h>
#include <Jolt/Physics/Collision/ShapeCast.h>
#include <Jolt/Physics/Constraints/DistanceConstraint.h>
#include <Jolt/Physics/Constraints/FixedConstraint.h>
#include <Jolt/Physics/Constraints/HingeConstraint.h>
#include <Jolt/Physics/Constraints/PointConstraint.h>
#include <Jolt/Physics/Constraints/SliderConstraint.h>
#include <Jolt/Physics/PhysicsSystem.h>
#include <Jolt/Physics/StateRecorder.h>
#include <Jolt/RegisterTypes.h>
#include <emscripten.h>
#include <algorithm>
#include <cstring>
#include <map>
#include <set>
#include <unordered_set>
#include <vector>

using namespace JPH;
#define API extern "C" EMSCRIPTEN_KEEPALIVE

union Word { float f; uint32 u; };
static std::vector<Word> input, output;
API Word *in(int words) {
	if (int(input.size()) < words) input.resize(words);
	return input.data();
}
API Word *out() { return output.data(); }
static void put(float f) { Word w; w.f = f; output.push_back(w); }
static void put(uint32 u) { Word w; w.u = u; output.push_back(w); }
static void put(Vec3Arg v) { put(v.GetX()); put(v.GetY()); put(v.GetZ()); }

struct Reader {
	const Word *at = input.data();
	float f() { return (at++)->f; }
	uint32 u() { return (at++)->u; }
	Vec3 v() { float x = f(), y = f(), z = f(); return Vec3(x, y, z); }
	Quat q() { float x = f(), y = f(), z = f(), w = f(); return Quat(x, y, z, w); }
};

struct Recorder final : StateRecorder {
	std::vector<uint8> bytes;
	const uint8 *from = nullptr, *end = nullptr;
	bool failed = false;
	void WriteBytes(const void *data, size_t n) override {
		size_t at = bytes.size();
		bytes.resize(at + n);
		memcpy(bytes.data() + at, data, n);
	}
	void ReadBytes(void *data, size_t n) override {
		if (failed || size_t(end - from) < n) { failed = true; memset(data, 0, n); return; }
		memcpy(data, from, n);
		from += n;
	}
	bool IsEOF() const override { return failed; }
	bool IsFailed() const override { return failed; }
};
static Recorder saved;

// --- Shapes ---

static std::vector<ShapeRefC> shapes{ nullptr };
static std::vector<uint32> vacant;

/// Rounding of the edges, which makes contacts cheaper. It does not make a shape larger.
static float rounding(float half) { return min(0.02f, 0.1f * half); }

template <class S> static ShapeRefC made(S &settings) {
	settings.SetEmbedded();
	Shape::ShapeResult result = settings.Create();
	return result.HasError() ? nullptr : ShapeRefC(result.Get());
}
template <class S> static ShapeRefC solid(S &&settings) {
	settings.mDensity = 1;
	return made(settings);
}

static ShapeRefC build(Reader &r) {
	switch (r.u()) {
	case 0: return solid(SphereShapeSettings(r.f()));
	case 1: { Vec3 half = r.v(); return solid(BoxShapeSettings(half, rounding(half.ReduceMin()))); }
	case 2: { float half = r.f(), radius = r.f(); return solid(CapsuleShapeSettings(half, radius)); }
	case 3: { float half = r.f(), radius = r.f(); return solid(CylinderShapeSettings(half, radius, rounding(min(half, radius)))); }
	case 4: { float half = r.f(), radius = r.f(); return solid(TaperedCylinderShapeSettings(half, 0, radius, 0)); }
	case 5: {
		Array<Vec3> points(r.u());
		AABox box;
		for (Vec3 &p : points) box.Encapsulate(p = r.v());
		float size = box.GetExtent().ReduceMax();
		ConvexHullShapeSettings settings(points, rounding(box.GetExtent().ReduceMin()));
		settings.mHullTolerance = min(1e-3f, 1e-4f * size);
		return solid(settings);
	}
	case 6: {
		VertexList vertices(r.u());
		IndexedTriangleList triangles(r.u());
		for (Float3 &v : vertices) r.v().StoreFloat3(&v);
		for (IndexedTriangle &t : triangles) { uint32 a = r.u(), b = r.u(), c = r.u(); t = IndexedTriangle(a, b, c, 0); }
		MeshShapeSettings settings(std::move(vertices), std::move(triangles));
		return made(settings);
	}
	case 7: {
		StaticCompoundShapeSettings settings;
		for (uint32 n = r.u(); n > 0; n--) {
			Vec3 at = r.v();
			Quat turn = r.q().Normalized();
			ShapeRefC part = build(r);
			if (!part) return nullptr;
			settings.AddShape(at, turn, part);
		}
		return made(settings);
	}
	case 8: {
		// Outlines without notches, as prisms around z = 0. Jolt cannot make a hull of one that is too thin, and nothing would notice it.
		float half = r.f();
		StaticCompoundShapeSettings settings;
		ShapeRefC last;
		uint32 count = 0;
		uint32 pieces = r.u();
		// Where two round pieces meet there is a groove, and a pebble sinks into it. Where two sharp ones meet, a fast body hits the seam.
		bool many = pieces > 1;
		for (uint32 n = pieces; n > 0; n--) {
			Array<Vec3> points;
			AABox box;
			for (uint32 m = r.u(); m > 0; m--) {
				float x = r.f(), y = r.f();
				for (float z : { -half, half }) { points.push_back(Vec3(x, y, z)); box.Encapsulate(points.back()); }
			}
			ConvexHullShapeSettings hull(points, many ? min(0.004f, 0.1f * box.GetExtent().ReduceMin()) : rounding(box.GetExtent().ReduceMin()));
			hull.mHullTolerance = min(1e-3f, 1e-4f * max(box.GetExtent().GetX(), box.GetExtent().GetY()));
			ShapeRefC part = solid(hull);
			if (!part) continue;
			settings.AddShape(Vec3::sZero(), Quat::sIdentity(), last = part);
			count++;
		}
		return count == 1 ? last : count == 0 ? nullptr : made(settings);
	}
	}
	return nullptr;
}
static uint32 keep(const Shape *s) {
	if (vacant.empty()) { shapes.push_back(s); return uint32(shapes.size() - 1); }
	uint32 id = vacant.back();
	vacant.pop_back();
	shapes[id] = s;
	return id;
}
/// 0 when Jolt cannot make it.
API uint32 shape() {
	Reader r;
	ShapeRefC s = build(r);
	return s ? keep(s) : 0;
}
API void unshape(uint32 id) { shapes[id] = nullptr; vacant.push_back(id); }

static bool meet(uint32 a, uint32 b) { return (a >> 16 & b & 0xffff) != 0 && (b >> 16 & a & 0xffff) != 0; }
#include "land.h"

// --- Worlds ---

static uint64 pairOf(uint32 a, uint32 b) { return a < b ? uint64(a) << 32 | b : uint64(b) << 32 | a; }

/// The group of a body holds its 32 bits of `Groups`, and the subgroup its id. Joined bodies do not meet unless they ask to.
struct Meet final : GroupFilter {
	std::unordered_set<uint64> joined;
	bool CanCollide(const CollisionGroup &a, const CollisionGroup &b) const override {
		return meet(a.GetGroupID(), b.GetGroupID()) && (joined.empty() || !joined.count(pairOf(a.GetSubGroupID(), b.GetSubGroupID())));
	}
};

enum Kind : uint32 { Fixed, Kinematic, Dynamic };
struct Own { Kind kind = Fixed; float gravity = 1, linear = 0, angular = 0; bool surface = false; };
struct Joint {
	Ref<TwoBodyConstraint> constraint;
	uint32 a, b;
	bool contacts;
};
struct Found { Vec3 normal; float impulse = 0, gap = FLT_MAX; std::vector<Vec3> points; };
/// All land is one body for Jolt, with the first index. A caller knows each piece of it by an id of its own, which has the bit
/// that no id of a body has. It follows from the place of the piece.
static constexpr uint32 cGround = 0, cPiece = 0x80000000;
struct World {
	PhysicsSystem system;
	const Land *land = nullptr;
	Ref<Meet> meet = new Meet;
	std::vector<Own> own;
	std::vector<Joint *> joints;
	/// The contacts between bodies that sleep, which Jolt forgets.
	std::map<uint64, std::vector<Found>> resting;
	uint32 fresh = 0;
	float unit = 1;
	/// Bodies move in x and y and turn around z.
	bool flat = false;
	BodyInterface &bodies() { return system.GetBodyInterfaceNoLock(); }
	/// The body with this id, or the land when it is that of a piece.
	Body &body(uint32 id) { return *system.GetBodyLockInterfaceNoLock().TryGetBody(BodyID(id & cPiece ? cGround : id)); }
	Own &of(const BodyID &id) { return own[id.GetIndex()]; }
	/// How a caller knows what a contact or a hit is with.
	uint32 nameOf(const BodyID &id, const SubShapeID &part) const {
		if (!land || id.GetIndex() != cGround) return id.GetIndexAndSequenceNumber();
		const Land::Piece *piece = land->pieceOf(part);
		return piece ? piece->id : ~0u;
	}
};
static const Land::Piece *pieceOf(const Body &body, const SubShapeID &part) {
	return body.GetShape()->GetSubType() == EShapeSubType::User1 ? static_cast<const Land *>(body.GetShape())->pieceOf(part) : nullptr;
}
static float frictionOf(const Body &body, const SubShapeID &part) { const Land::Piece *piece = pieceOf(body, part); return piece ? piece->friction : body.GetFriction(); }
static float restitutionOf(const Body &body, const SubShapeID &part) { const Land::Piece *piece = pieceOf(body, part); return piece ? piece->restitution : body.GetRestitution(); }
/// It hears nothing. But without a listener, Jolt does not write down what a fast body met on its way. The groups of two bodies
/// have met already, and each piece of the land has its own.
struct Listener final : ContactListener {
	ValidateResult OnContactValidate(const Body &a, const Body &b, RVec3Arg, const CollideShapeResult &r) override {
		if (a.GetShape()->GetSubType() != EShapeSubType::User1 && b.GetShape()->GetSubType() != EShapeSubType::User1) return ValidateResult::AcceptAllContactsForThisBodyPair;
		const Land::Piece *one = pieceOf(a, r.mSubShapeID1), *two = pieceOf(b, r.mSubShapeID2);
		bool meets = one ? meet(one->groups, b.GetCollisionGroup().GetGroupID()) : two && meet(two->groups, a.GetCollisionGroup().GetGroupID());
		return meets ? ValidateResult::AcceptContact : ValidateResult::RejectContact;
	}
};

static TempAllocator *temp;
static JobSystem *jobs;
static BroadPhaseLayerInterfaceTable *broad;
static ObjectLayerPairFilterTable *layers;
static ObjectVsBroadPhaseLayerFilterTable *wide;

/// Jolt looks ahead, and takes the edge or the side of the next block of a floor for something in the way. It is not if a
/// body that is a little higher or lower does not meet it.
struct Seams final : CollideShapeCollector {
	/// Further than Jolt looks ahead.
	static inline Vec3 up = Vec3::sAxisY();
	static inline float lift = 0;
	CollideShapeCollector &next;
	std::vector<CollideShapeResult> ahead;
	explicit Seams(CollideShapeCollector &next) : CollideShapeCollector(next), next(next) {}

	static bool along(const CollideShapeResult::Face &face, Vec3Arg way) {
		if (face.size() < 3) return false;
		Vec3 normal = (face[1] - face[0]).Cross(face[2] - face[0]).NormalizedOr(Vec3::sZero());
		return abs(normal.Dot(way)) > 0.9998f;
	}
	/// The side of something, or an edge. A slope is neither.
	static bool blocks(const CollideShapeResult &r) {
		Vec3 way = r.mPenetrationAxis.NormalizedOr(up);
		float rise = abs(way.Dot(up));
		return rise < 0.1f || (rise < 0.985f && !along(r.mShape1Face, way) && !along(r.mShape2Face, way));
	}
	void AddHit(const CollideShapeResult &r) override {
		if (lift > 0 && r.mPenetrationDepth < 0 && blocks(r)) { ahead.push_back(r); return; }
		next.AddHit(r);
		UpdateEarlyOutFraction(next.GetEarlyOutFraction());
	}
	struct Any final : CollideShapeCollector {
		bool met = false;
		void AddHit(const CollideShapeResult &r) override {
			if (blocks(r)) { met = true; ForceEarlyOut(); }
		}
	};
	void finish(const Body &a, const Body &b, Mat44Arg ta, Mat44Arg tb, const CollideShapeSettings &settings, const ShapeFilter &filter) {
		if (ahead.empty()) return;
		for (float by : { lift, -lift }) {
			Any any;
			CollisionDispatch::sCollideShapeVsShape(a.GetShape(), b.GetShape(), Vec3::sOne(), Vec3::sOne(), ta.PostTranslated(up * by), tb, SubShapeIDCreator(), SubShapeIDCreator(), settings, any, filter);
			if (!any.met) return;
		}
		for (const CollideShapeResult &r : ahead) next.AddHit(r);
	}
};
#include "flat.h"
/// The system of the world that steps, when it is a flat one.
static const PhysicsSystem *plane;

API World *create(uint32 bodies, uint32 contacts, float x, float y, float z, float unit, uint32 flat) {
	if (!temp) {
		RegisterDefaultAllocator();
		Factory::sInstance = new Factory();
		RegisterTypes();
		Land::enlist();
		temp = new TempAllocatorImplWithMallocFallback(8 << 20);
		jobs = new JobSystemSingleThreaded(cMaxPhysicsJobs);
		broad = new BroadPhaseLayerInterfaceTable(2, 2);
		layers = new ObjectLayerPairFilterTable(2);
		for (int i = 0; i < 2; i++) {
			broad->MapObjectToBroadPhaseLayer(ObjectLayer(i), BroadPhaseLayer(BroadPhaseLayer::Type(i)));
			layers->EnableCollision(ObjectLayer(i), 1);
		}
		wide = new ObjectVsBroadPhaseLayerFilterTable(*broad, 2, *layers, 2);
	}
	World *w = new World;
	w->unit = unit;
	w->flat = flat;
	w->own.resize(bodies);
	w->system.Init(bodies, 1, contacts, contacts, *broad, *wide, *layers);
	w->system.SetGravity(Vec3(x, y, z));
	PhysicsSettings s;
	s.mPenetrationSlop = 0.005f * unit;
	// Cast bodies from this part of their size per step. With Jolt's 0.75, a capsule of 0.2 m lands up to 9 cm deep.
	s.mLinearCastThreshold = 0.1f;
	s.mSpeculativeContactDistance *= unit;
	s.mManifoldTolerance *= unit;
	s.mMaxPenetrationDistance *= unit;
	s.mBodyPairCacheMaxDeltaPositionSq *= unit * unit;
	s.mContactPointPreserveLambdaMaxDistSq *= unit * unit;
	s.mMinVelocityForRestitution *= unit;
	s.mPointVelocitySleepThreshold *= unit;
	w->system.SetPhysicsSettings(s);
	w->system.SetCombineFriction([](const Body &a, const SubShapeID &pa, const Body &b, const SubShapeID &pb) { return 0.5f * (frictionOf(a, pa) + frictionOf(b, pb)); });
	w->system.SetCombineRestitution([](const Body &a, const SubShapeID &pa, const Body &b, const SubShapeID &pb) { return 0.5f * (restitutionOf(a, pa) + restitutionOf(b, pb)); });
	static Listener listener;
	w->system.SetContactListener(&listener);
	// A mesh stops bodies from both sides.
	w->system.SetSimCollideBodyVsBody([](const Body &a, const Body &b, Mat44Arg ta, Mat44Arg tb, CollideShapeSettings &settings, CollideShapeCollector &collector, const ShapeFilter &filter) {
		settings.mBackFaceMode = EBackFaceMode::CollideWithBackFaces;
		if (plane) {
			Outline outline{ *plane, a, b, a.GetCenterOfMassPosition() - ta.GetTranslation(), false };
			Flat of(collector, outline, settings.mMaxSeparationDistance);
			PhysicsSystem::sDefaultSimCollideBodyVsBody(a, b, ta, tb, settings, of, filter);
			return;
		}
		const uint32 groups = a.GetCollisionGroup().GetGroupID();
		Land::against = b.GetShape()->GetSubType() == EShapeSubType::User1 ? &groups : nullptr;
		Seams seams(collector);
		PhysicsSystem::sDefaultSimCollideBodyVsBody(a, b, ta, tb, settings, seams, filter);
		seams.finish(a, b, ta, tb, settings, filter);
		Land::against = nullptr;
	});
	return w;
}

API void unjoin(World *w, Joint *j) {
	w->system.RemoveConstraint(j->constraint);
	w->joints.erase(std::find(w->joints.begin(), w->joints.end(), j));
	delete j;
}
API void removeBody(World *w, uint32 id) {
	w->bodies().RemoveBody(BodyID(id));
	w->bodies().DestroyBody(BodyID(id));
}
API void destroy(World *w) {
	while (!w->joints.empty()) unjoin(w, w->joints.back());
	BodyIDVector ids;
	w->system.GetBodies(ids);
	for (const BodyID &id : ids) removeBody(w, id.GetIndexAndSequenceNumber());
	delete w;
}
API void wake(World *w, uint32 id) {
	if (!w->body(id).IsStatic()) w->bodies().ActivateBody(BodyID(id));
}
/// Let the bodies stand on another land, or on none. Its body has the same bounds as before, so nothing else has to know.
API int stand(World *w, uint32 land) {
	Body *body = w->system.GetBodyLockInterfaceNoLock().TryGetBody(BodyID(cGround));
	w->land = land ? landOf(land) : nullptr;
	if (!land) {
		if (body) removeBody(w, cGround);
		return 1;
	}
	if (body) { body->mShape = w->land; return 1; }
	BodyCreationSettings c(w->land, RVec3::sZero(), Quat::sIdentity(), EMotionType::Static, 0);
	c.mEnhancedInternalEdgeRemoval = true;
	c.mCollisionGroup = CollisionGroup(w->meet, 0xffffffff, cGround);
	Own &own = w->own[cGround];
	own = Own();
	own.surface = true;
	if (!w->bodies().CreateBodyWithID(BodyID(cGround), c)) return 0;
	w->bodies().AddBody(BodyID(cGround), EActivation::DontActivate);
	w->fresh++;
	return 1;
}
/// The land came, went or changed between these places. Bodies there forget how they touched it, and wake.
API void stir(World *w, float left, float near, float right, float far) {
	BodyIDVector ids;
	w->system.GetBodies(ids);
	std::sort(ids.begin(), ids.end());
	for (const BodyID &id : ids) {
		Body &body = w->body(id.GetIndexAndSequenceNumber());
		const AABox &box = body.GetWorldSpaceBounds();
		if (body.IsStatic() || box.mMax.GetX() < left || box.mMin.GetX() > right || box.mMax.GetZ() < near || box.mMin.GetZ() > far) continue;
		w->bodies().InvalidateContactCache(id);
		w->bodies().ActivateBody(id);
		body.ResetSleepTimer();
	}
}

enum Flag : uint32 { Sensor = 4, CanSleep = 8, LockRotation = 16, Surface = 32 };
/// `flags` begins with the kind of the body.
API int addBody(World *w, uint32 id, uint32 shapeId, uint32 flags, uint32 groups) {
	Reader r;
	Kind kind = Kind(flags & 3);
	const Shape *shape = shapes[shapeId];
	Vec3 at = r.v();
	Quat turn = r.q().Normalized();
	Vec3 linear = r.v(), angular = r.v();
	bool sensor = flags & Sensor;
	// A static sensor notices only what is awake, and no static bodies. A kinematic one that stays awake notices all.
	EMotionType type = kind == Dynamic ? EMotionType::Dynamic : kind == Kinematic || sensor ? EMotionType::Kinematic : EMotionType::Static;
	BodyCreationSettings c(shape, at, turn, type, type == EMotionType::Static ? 0 : 1);
	c.mFriction = r.f();
	c.mRestitution = r.f();
	float density = r.f();
	Own &own = w->own[BodyID(id).GetIndex()];
	own.kind = kind;
	own.gravity = r.f() * (kind == Dynamic);
	own.linear = r.f();
	own.angular = r.f();
	own.surface = flags & Surface;
	if (kind != Fixed) { c.mLinearVelocity = linear; c.mAngularVelocity = angular; }
	c.mIsSensor = sensor;
	c.mAllowSleeping = (flags & CanSleep) && !sensor;
	c.mCollideKinematicVsNonDynamic = type != EMotionType::Static;
	// It drops contacts where outlines meet at an angle. In the plane, `Outline` does this.
	c.mEnhancedInternalEdgeRemoval = !w->flat;
	c.mMotionQuality = kind == Dynamic ? EMotionQuality::LinearCast : EMotionQuality::Discrete;
	c.mMaxLinearVelocity = c.mMaxAngularVelocity = 1e9f;
	c.mGravityFactor = own.gravity;
	c.mLinearDamping = own.linear;
	c.mAngularDamping = own.angular;
	if (flags & LockRotation) c.mAllowedDOFs = EAllowedDOFs::TranslationX | EAllowedDOFs::TranslationY | EAllowedDOFs::TranslationZ;
	if (w->flat) c.mAllowedDOFs = flags & LockRotation ? EAllowedDOFs::TranslationX | EAllowedDOFs::TranslationY : EAllowedDOFs::Plane2D;
	c.mCollisionGroup = CollisionGroup(w->meet, groups, id);
	float scale = 1;
	c.mOverrideMassProperties = EOverrideMassProperties::MassAndInertiaProvided;
	if (kind == Dynamic) {
		// Jolt takes a small inertia for none, so give it one of about 1, and scale it afterwards.
		c.mMassPropertiesOverride = shape->GetMassProperties();
		float by = 1 / c.mMassPropertiesOverride.mInertia.GetDiagonal3().ReduceMax();
		c.mMassPropertiesOverride.ScaleToMass(c.mMassPropertiesOverride.mMass * by);
		scale = by / density;
	} else {
		c.mMassPropertiesOverride.mMass = 1;
		c.mMassPropertiesOverride.mInertia = Mat44::sIdentity();
	}
	Body *body = w->bodies().CreateBodyWithID(BodyID(id), c);
	if (!body) return 0;
	if (kind == Dynamic) {
		MotionProperties *motion = body->GetMotionProperties();
		motion->SetInverseMass(motion->GetInverseMassUnchecked() * scale);
		motion->SetInverseInertia(motion->GetInverseInertiaDiagonal() * scale, motion->GetInertiaRotation());
		if (w->flat) {
			// Of the outline, and not of the solid that stands for it.
			float mass = r.f() * density, inertia = r.f() * density;
			motion->SetInverseMass(1 / mass);
			motion->SetInverseInertia(flags & LockRotation ? Vec3::sZero() : Vec3(0, 0, 1 / inertia), Quat::sIdentity());
		}
	}
	w->bodies().AddBody(body->GetID(), type == EMotionType::Static ? EActivation::DontActivate : EActivation::Activate);
	w->fresh++;
	return 1;
}

// --- Joints ---

/// Kind, contacts, both anchors, then what the kind needs. `a` is the parent.
API Joint *join(World *w, uint32 a, uint32 b) {
	Reader r;
	uint32 kind = r.u();
	bool contacts = r.u();
	Body &parent = w->body(a), &child = w->body(b);
	Vec3 one = r.v() - parent.GetShape()->GetCenterOfMass(), two = r.v() - child.GetShape()->GetCenterOfMass();
	TwoBodyConstraint *made = nullptr;
	auto place = [&](auto &s) { s.mSpace = EConstraintSpace::LocalToBodyCOM; s.mPoint1 = one; s.mPoint2 = two; s.SetEmbedded(); };
	// The acceleration is the factor times what is missing to the speed.
	auto motor = [](MotorSettings &m, float factor) { m.mSpringSettings = SpringSettings(ESpringMode::MassNormalizedStiffnessAndDamping, 0, factor); };
	switch (kind) {
	case 0: {
		FixedConstraintSettings s;
		place(s);
		Quat turn = r.q().Normalized();
		s.mAxisX1 = turn.RotateAxisX();
		s.mAxisY1 = turn.RotateAxisY();
		made = s.Create(parent, child);
		break;
	}
	case 1: case 2: {
		Vec3 axis = r.v().Normalized(), side = axis.GetNormalizedPerpendicular();
		bool limited = r.u();
		float low = r.f(), high = r.f();
		bool driven = r.u();
		float speed = r.f(), factor = r.f();
		if (kind == 1) {
			HingeConstraintSettings s;
			place(s);
			s.mHingeAxis1 = s.mHingeAxis2 = axis;
			s.mNormalAxis1 = s.mNormalAxis2 = side;
			if (limited && high - low < 2 * JPH_PI) {
				// Jolt wants 0 between the limits, so count from their middle.
				float half = 0.5f * (high - low);
				s.mNormalAxis1 = Quat::sRotation(axis, low + half) * side;
				s.mLimitsMin = -half;
				s.mLimitsMax = half;
			}
			motor(s.mMotorSettings, factor);
			HingeConstraint *c = static_cast<HingeConstraint *>(s.Create(parent, child));
			if (driven) { c->SetMotorState(EMotorState::PositionAndVelocity); c->SetTargetAngularVelocity(speed); }
			made = c;
		} else {
			SliderConstraintSettings s;
			place(s);
			s.mSliderAxis1 = s.mSliderAxis2 = axis;
			s.mNormalAxis1 = s.mNormalAxis2 = side;
			if (limited) { s.mLimitsMin = low; s.mLimitsMax = high; }
			motor(s.mMotorSettings, factor);
			SliderConstraint *c = static_cast<SliderConstraint *>(s.Create(parent, child));
			if (driven) { c->SetMotorState(EMotorState::PositionAndVelocity); c->SetTargetVelocity(speed); }
			made = c;
		}
		break;
	}
	case 3: { PointConstraintSettings s; place(s); made = s.Create(parent, child); break; }
	case 4: case 5: {
		DistanceConstraintSettings s;
		place(s);
		float length = r.f();
		s.mMinDistance = kind == 4 ? 0 : length;
		s.mMaxDistance = length;
		if (kind == 5) { float stiffness = r.f(), damping = r.f(); s.mLimitsSpringSettings = SpringSettings(ESpringMode::StiffnessAndDamping, stiffness, damping); }
		made = s.Create(parent, child);
		break;
	}
	}
	made->SetNumVelocityStepsOverride(20);
	made->SetNumPositionStepsOverride(8);
	Joint *j = new Joint{ made, a, b, contacts };
	w->system.AddConstraint(made);
	w->joints.push_back(j);
	wake(w, a);
	wake(w, b);
	return j;
}
/// Jolt solves joints in the order that they are in, so a live world and a restored one have to agree on it.
API void orderJoints(World *w, int n) {
	Reader r;
	for (Joint *j : w->joints) w->system.RemoveConstraint(j->constraint);
	w->joints.clear();
	w->meet->joined.clear();
	for (int i = 0; i < n; i++) {
		Joint *j = reinterpret_cast<Joint *>(r.u());
		w->joints.push_back(j);
		w->system.AddConstraint(j->constraint);
		if (!j->contacts) w->meet->joined.insert(pairOf(j->a, j->b));
	}
}

// --- Contacts ---

using Contacts = ContactConstraintManager;
static const Contacts::ManifoldCache &cacheOf(World *w) {
	const Contacts &c = w->system.mContactManager;
	return c.mCache[c.mCacheWriteIdx ^ 1];
}
/// A manifold where the bodies are now, with the normal from the first body of its key to the second.
static Found read(World *w, const Contacts::MKeyValue *kv) {
	const Contacts::CachedManifold &m = kv->GetValue();
	const Body &a = w->body(kv->GetKey().GetBody1ID().GetIndexAndSequenceNumber()), &b = w->body(kv->GetKey().GetBody2ID().GetIndexAndSequenceNumber());
	Found found;
	// Jolt keeps the normal in the space of the second body, as that was before the bodies moved.
	Quat turn = b.GetRotation();
	if (!b.IsStatic()) {
		Vec3 spin = b.GetAngularVelocity() * w->system.mPreviousStepDeltaTime;
		if (float angle = spin.Length(); angle > 1e-6f) turn = Quat::sRotation(spin / angle, -angle) * turn;
	}
	found.normal = (turn * Vec3::sLoadFloat3Unsafe(m.mContactNormal)).NormalizedOr(Vec3::sAxisY());
	for (uint32 i = 0; i < m.mNumContactPoints; i++) {
		const Contacts::CachedContactPoint &p = m.mContactPoints[i];
		Vec3 one = a.GetCenterOfMassTransform() * Vec3::sLoadFloat3Unsafe(p.mPosition1), two = b.GetCenterOfMassTransform() * Vec3::sLoadFloat3Unsafe(p.mPosition2);
		found.impulse += p.mNonPenetrationLambda;
		found.gap = min(found.gap, (two - one).Dot(found.normal));
		found.points.push_back(0.5f * (one + two));
	}
	return found;
}
/// Jolt looks 2 cm ahead for contacts. Bodies touch when they push each other, or are this near.
static bool touching(World *w, const Found &found) { return found.impulse > 0 || found.gap <= 0.002f * w->unit; }

/// Whom two bodies are for a caller where they touch.
static uint64 namesOf(World *w, const SubShapeIDPair &key) {
	return pairOf(w->nameOf(key.GetBody1ID(), key.GetSubShapeID1()), w->nameOf(key.GetBody2ID(), key.GetSubShapeID2()));
}
/// The manifolds of two bodies that touch.
static std::vector<Found> between(World *w, uint32 a, uint32 b) {
	const Contacts::ManifoldCache &cache = cacheOf(w);
	uint32 one = w->body(a).GetID().GetIndexAndSequenceNumber(), two = w->body(b).GetID().GetIndexAndSequenceNumber();
	BodyPair key(BodyID(min(one, two)), BodyID(max(one, two)));
	std::vector<Found> found;
	if (const Contacts::BPKeyValue *pair = cache.Find(key, key.GetHash())) {
		Array<const Contacts::MKeyValue *> all;
		cache.GetAllManifoldsSorted(pair->GetValue(), all);
		for (const Contacts::MKeyValue *kv : all) {
			if (namesOf(w, kv->GetKey()) != pairOf(a, b)) continue;
			Found f = read(w, kv);
			if (touching(w, f)) found.push_back(std::move(f));
		}
	}
	return found;
}
static std::set<uint64> touches(World *w) {
	std::set<uint64> pairs;
	const Contacts::ManifoldCache &cache = cacheOf(w);
	Array<const Contacts::BPKeyValue *> all;
	cache.mCachedBodyPairs.GetAllKeyValues(all);
	for (const Contacts::BPKeyValue *pair : all) {
		const BodyID &a = pair->GetKey().mBodyA, &b = pair->GetKey().mBodyB;
		bool sensor = w->body(a.GetIndexAndSequenceNumber()).IsSensor() || w->body(b.GetIndexAndSequenceNumber()).IsSensor();
		// A body can touch several pieces of the land.
		bool one = !w->land || a.GetIndex() != cGround;
		for (uint32 at = pair->GetValue().mFirstCachedManifold; at != Contacts::ManifoldMap::cInvalidHandle; at = cache.FromHandle(at)->GetValue().mNextWithSameBodyPair) {
			const Contacts::MKeyValue *kv = cache.FromHandle(at);
			if (!sensor && !touching(w, read(w, kv))) continue;
			pairs.insert(namesOf(w, kv->GetKey()));
			if (one) break;
		}
	}
	Array<const Contacts::MKeyValue *> fast;
	cache.GetAllCCDManifoldsSorted(fast);
	for (const Contacts::MKeyValue *kv : fast) pairs.insert(namesOf(w, kv->GetKey()));
	return pairs;
}

// --- Step ---

static bool finite(Vec3Arg v) { return !v.IsNaN() && v.Abs().ReduceMax() <= FLT_MAX; }
static bool sleep(World *w, uint64 pair) { return !w->body(uint32(pair >> 32)).IsActive() && !w->body(uint32(pair)).IsActive(); }
static void wakeOther(World *w, const std::set<uint64> &touch, const std::unordered_set<uint32> &moved) {
	for (uint64 pair : touch) {
		uint32 a = uint32(pair >> 32), b = uint32(pair);
		if (moved.count(a)) wake(w, b);
		if (moved.count(b)) wake(w, a);
	}
	for (Joint *j : w->joints) {
		if (moved.count(j->a)) wake(w, j->b);
		if (moved.count(j->b)) wake(w, j->a);
	}
}

/// 21 words for each body (id, pose, velocity, impulse, pace) and then the pairs that touch. Writes 13 words for each body
/// (pose, velocity) and then the pairs that began or ended: both ids, 1 or 0, and the substep.
/// Returns -1 when there was no room for all contacts, and -2 for a number that is not finite. When tiles of the land were
/// wanted, nothing of it is right.
API int step(World *w, int n, int pairs, float dt, int substeps) {
	Reader r;
	BodyInterface &bodies = w->bodies();
	std::vector<uint32> ids;
	std::unordered_set<uint32> moved;
	for (int i = 0; i < n; i++) {
		uint32 id = r.u();
		ids.push_back(id);
		Body &body = w->body(id);
		const Own &own = w->of(body.GetID());
		Vec3 at, linear, angular, push, spin;
		Quat turn;
		if (w->flat) {
			at = across(r);
			// A quaternion that goes to an angle and back is another one, and the body would count as moved.
			float angle = r.f();
			if (!isfinite(angle)) return -2;
			turn = angle == angleOf(body.GetRotation()) ? body.GetRotation() : around(angle);
			linear = across(r); angular = Vec3(0, 0, r.f()); push = across(r); spin = Vec3(0, 0, r.f());
		} else { at = r.v(); turn = r.q(); linear = r.v(); angular = r.v(); push = r.v(); spin = r.v(); }
		float pace = r.f();
		if (!finite(at) || turn.IsNaN() || !finite(linear) || !finite(angular) || !finite(push) || !finite(spin)) return -2;
		// The same steps for a live world and a restored one, so nothing here may ask what the body was in the tick before.
		if (own.kind == Dynamic) {
			body.SetMotionType(pace > 0 ? EMotionType::Dynamic : EMotionType::Kinematic);
			MotionProperties *motion = body.GetMotionProperties();
			// What bounces off a held body counts its gravity too.
			motion->SetGravityFactor(own.gravity * pace * pace);
			if (pace > 0) {
				motion->SetLinearDamping(own.linear * pace);
				motion->SetAngularDamping(own.angular * pace);
			}
		}
		if (body.GetPosition() != at || body.GetRotation() != turn) {
			if (body.GetRotation() != turn) turn = turn.Normalized();
			bodies.SetPositionAndRotation(body.GetID(), at, turn, body.IsStatic() ? EActivation::DontActivate : EActivation::Activate);
			moved.insert(id);
		}
		if (own.kind == Fixed) continue;
		if (body.GetLinearVelocity() != linear || body.GetAngularVelocity() != angular) bodies.SetLinearAndAngularVelocity(body.GetID(), linear, angular);
		// Slow time, or a slow platform, is not rest.
		bool still = linear == Vec3::sZero() && angular == Vec3::sZero();
		if (own.kind == Dynamic ? pace < 1 : !still) {
			bodies.ActivateBody(body.GetID());
			body.ResetSleepTimer();
		}
		if (push != Vec3::sZero()) bodies.AddImpulse(body.GetID(), push);
		if (spin != Vec3::sZero()) bodies.AddAngularImpulse(body.GetID(), spin);
	}
	Vec3 gravity = w->system.GetGravity();
	Seams::up = -gravity.NormalizedOr(-Vec3::sAxisY());
	Seams::lift = gravity == Vec3::sZero() ? 0 : 0.03f * w->unit;
	plane = w->flat ? &w->system : nullptr;
	ContactConstraintManager::sSolvePairs = w->flat;
	// Each piece of the land has its own friction and its own name, so a body that lies on two has a contact with either.
	PhysicsSystem::sMayMerge = !w->land ? nullptr : [](const Body &a, const Body &b, const SubShapeID &a1, const SubShapeID &b1, const SubShapeID &a2, const SubShapeID &b2) {
		return pieceOf(a, a1) == pieceOf(a, a2) && pieceOf(b, b1) == pieceOf(b, b2);
	};
	PhysicsSystem::sCastHit = !w->flat ? nullptr : [](const Body &a, const Body &b, RVec3Arg base, ShapeCastResult &r) {
		Leaf own(a, r.mSubShapeID1, base), part(b, r.mSubShapeID2, base);
		if (r.mFraction == 0) flatten(r, own, part);
		else r.mPenetrationAxis.SetZ(0);
		// Two bodies that come apart, or slide past each other, would stop in the air. A slide is never exact, so it may be a little off.
		if (Vec3 way = a.GetLinearVelocity() - b.GetLinearVelocity(); b.IsDynamic()) return way.Dot(r.mPenetrationAxis) > 0.01f * way.Length() * r.mPenetrationAxis.Length();
		return Outline{ *plane, a, b, base, true }.mend(r, own, part, r.mFraction > 0);
	};
	std::set<uint64> touch;
	for (int i = 0; i < pairs; i++) { uint32 a = r.u(), b = r.u(); touch.insert(pairOf(a, b)); }
	if (!moved.empty()) wakeOther(w, touch, moved);
	if (w->fresh > 64) w->system.OptimizeBroadPhase();
	w->fresh = 0;

	std::vector<uint32> events;
	auto tell = [&](uint64 pair, uint32 begin, int substep) { events.insert(events.end(), { uint32(pair >> 32), uint32(pair), begin, uint32(substep) }); };
	for (int i = 0; i < substeps; i++) {
		for (uint64 pair : touch)
			if (sleep(w, pair) && !w->resting.count(pair)) w->resting[pair] = between(w, uint32(pair >> 32), uint32(pair));
		if (w->system.Update(dt / substeps, 1, temp, jobs) != EPhysicsUpdateError::None) return -1;
		std::set<uint64> now = touches(w);
		for (auto it = w->resting.begin(); it != w->resting.end();) {
			if (touch.count(it->first) && sleep(w, it->first)) now.insert((it++)->first);
			else it = w->resting.erase(it);
		}
		for (uint64 pair : touch) if (!now.count(pair)) tell(pair, 0, i);
		for (uint64 pair : now) if (!touch.count(pair)) tell(pair, 1, i);
		touch = std::move(now);
	}
	output.clear();
	for (uint32 id : ids) {
		const Body &body = w->body(id);
		Quat q = body.GetRotation();
		if (w->flat) {
			Vec3 at = Vec3(body.GetPosition()), v = body.IsStatic() ? Vec3::sZero() : body.GetLinearVelocity();
			put(at.GetX()); put(at.GetY()); put(angleOf(q)); put(v.GetX()); put(v.GetY());
			put(body.IsStatic() ? 0.0f : body.GetAngularVelocity().GetZ());
			continue;
		}
		put(Vec3(body.GetPosition()));
		put(q.GetX()); put(q.GetY()); put(q.GetZ()); put(q.GetW());
		put(body.IsStatic() ? Vec3::sZero() : body.GetLinearVelocity());
		put(body.IsStatic() ? Vec3::sZero() : body.GetAngularVelocity());
	}
	for (uint32 e : events) put(e);
	return int(events.size() / 4);
}

// --- Saves ---

API int save(World *w) {
	saved.bytes.clear();
	w->system.SaveState(saved);
	saved.Write(uint32(w->resting.size()));
	for (const auto &[pair, all] : w->resting) {
		saved.Write(pair);
		saved.Write(uint32(all.size()));
		for (const Found &f : all) {
			saved.Write(f.normal);
			saved.Write(f.impulse);
			saved.Write(uint32(f.points.size()));
			for (Vec3 p : f.points) saved.Write(p);
		}
	}
	return int(saved.bytes.size());
}
API uint8 *savedBytes() { return saved.bytes.data(); }
/// The world holds the bodies and the joints of the save already. 0 when the bytes do not fit them.
API int load(World *w, int length) {
	Recorder from;
	from.from = reinterpret_cast<const uint8 *>(input.data());
	from.end = from.from + length;
	// It is the caller's doing when a world has other bodies than its bytes. The count is after the parts, the gravity and `dt`.
	uint32 count = 0;
	size_t at = 1 + 4 * sizeof(float);
	if (size_t(length) >= at + 4) memcpy(&count, from.from + at, 4);
	if (count != w->system.GetNumBodies()) return 0;
	if (!w->system.RestoreState(from)) return 0;
	auto size = [&]() { uint32 n = 0; from.Read(n); return from.failed ? 0 : n; };
	w->resting.clear();
	for (uint32 pairs = size(); pairs > 0 && !from.failed; pairs--) {
		uint64 pair;
		from.Read(pair);
		std::vector<Found> &all = w->resting[pair];
		for (uint32 n = size(); n > 0 && !from.failed; n--) {
			Found f;
			from.Read(f.normal);
			from.Read(f.impulse);
			for (uint32 points = size(); points > 0 && !from.failed; points--) { Vec3 p; from.Read(p); f.points.push_back(p); }
			all.push_back(std::move(f));
		}
	}
	return !from.failed && from.from == from.end;
}

// --- Questions ---

struct Ask final : BodyFilter {
	World *world = nullptr;
	uint32 sensors = 0, groups = 0;
	bool grouped = false, surfaces = true, dynamic = true;
	std::vector<uint32> exclude;
	bool ShouldCollide(const BodyID &id) const override { return std::find(exclude.begin(), exclude.end(), id.GetIndexAndSequenceNumber()) == exclude.end(); }
	bool ShouldCollideLocked(const Body &body) const override {
		return (sensors == 0 || body.IsSensor() == (sensors == 2)) && (!grouped || (world->land && body.GetID().GetIndex() == cGround) || meet(groups, body.GetCollisionGroup().GetGroupID())) &&
			(surfaces || !world->of(body.GetID()).surface) && (dynamic || world->of(body.GetID()).kind != Dynamic);
	}
	/// The land is one body, so whether a piece of it is meant shows only once it is hit.
	bool takes(const BodyID &id, const SubShapeID &part) const {
		if (!world->land || id.GetIndex() != cGround) return true;
		const Land::Piece *piece = world->land->pieceOf(part);
		return piece && (!grouped || meet(groups, piece->groups)) && std::find(exclude.begin(), exclude.end(), piece->id) == exclude.end();
	}
};
static Ask ask;
/// Sensors: 0 with them, 1 without, 2 only them. The bodies to leave out are in the input.
API void filter(uint32 sensors, uint32 grouped, uint32 groups, int n) {
	Reader r;
	ask.sensors = sensors;
	ask.grouped = grouped;
	ask.groups = groups;
	ask.exclude.clear();
	for (int i = 0; i < n; i++) ask.exclude.push_back(r.u());
}

struct Sweep { bool hit = false; float along = 0, depth = 0, room = 0; Vec3 normal = Vec3::sZero(), point = Vec3::sZero(); BodyID body; SubShapeID part; };
/// A cast that keeps a gap sees this many gaps further, so that it sees what it nears at a small angle.
static constexpr float cAhead = 20;
/// The first hit, or with a gap the one that leaves the least room. Bodies come in the order of a tree that a restored world
/// builds in another way, so the smaller id wins a tie.
struct Nearest final : CastShapeCollector {
	World *w;
	Sweep best;
	float length, gap;
	Vec3 way;
	RVec3 base;
	const RShapeCast *cast;
	bool leaving;
	/// The cast is exact to about four digits. Where it met a face, the normal of the face is exact.
	Vec3 exact(const ShapeCastResult &r) const {
		Vec3 normal = -r.mPenetrationAxis.NormalizedOr(way);
		Vec3 face = w->body(r.mBodyID2.GetIndexAndSequenceNumber()).GetWorldSpaceSurfaceNormal(r.mSubShapeID2, base + r.mContactPointOn2);
		if (face.Dot(normal) < 0) face = -face;
		return face.Dot(normal) > 0.9995f ? face : normal;
	}
	void AddHit(const ShapeCastResult &hit) override {
		if (!ask.takes(hit.mBodyID2, hit.mSubShapeID2)) return;
		ShapeCastResult r = hit;
		if (w->flat && r.mFraction == 0) flatten(r, Leaf(cast->mShape, r.mSubShapeID1, Vec3::sZero(), cast->mCenterOfMassStart.GetQuaternion()), Leaf(w->body(r.mBodyID2.GetIndexAndSequenceNumber()), r.mSubShapeID2, base));
		Vec3 normal = exact(r);
		float toward = -normal.Dot(way);
		if (leaving && toward <= 1e-5f) return;
		float along = r.mFraction * length, depth = r.mFraction > 0 ? 0 : r.mPenetrationDepth, room = along - gap / max(toward, 1 / cAhead);
		if (best.hit && (room > best.room || (room == best.room && (depth < best.depth || (depth == best.depth && !(r.mBodyID2 < best.body)))))) return;
		best = { true, along, depth, room, normal, r.mContactPointOn2, r.mBodyID2, r.mSubShapeID2 };
		UpdateEarlyOutFraction(min(GetEarlyOutFraction(), max((room + gap * cAhead) / length * (1 + 2 * FLT_EPSILON), FLT_MIN)));
	}
};
/// Cast a shape along a unit vector. With `leaving`, it goes out of what it is in, and past what it only grazes. `room` is how
/// far it gets before it is within the gap of what it hits.
static Sweep sweep(World *w, const Shape *shape, Mat44Arg middle, Vec3Arg way, float length, bool leaving, float gap = 0) {
	length += gap * cAhead;
	ShapeCastSettings s;
	s.mBackFaceModeTriangles = s.mBackFaceModeConvex = EBackFaceMode::CollideWithBackFaces;
	s.mActiveEdgeMode = EActiveEdgeMode::CollideWithAll;
	s.mUseShrunkenShapeAndConvexRadius = true;
	s.mReturnDeepestPoint = true;
	Nearest nearest;
	nearest.length = length;
	nearest.way = way;
	nearest.leaving = leaving;
	nearest.gap = gap;
	RVec3 base = middle.GetTranslation();
	nearest.w = w;
	nearest.base = base;
	RShapeCast cast(shape, Vec3::sOne(), middle, way * length);
	nearest.cast = &cast;
	w->system.GetNarrowPhaseQueryNoLock().CastShape(cast, s, base, nearest, {}, {}, ask);
	Sweep &hit = nearest.best;
	if (!hit.hit) return hit;
	hit.point += base;
	hit.room = max(0.0f, hit.room);
	return hit;
}

static uint32 nameOf(const BodyID &id) { return id.GetIndexAndSequenceNumber(); }
struct Ray final : CastRayCollector {
	RayCastResult best;
	bool hit = false;
	void AddHit(const RayCastResult &r) override {
		if (!ask.takes(r.mBodyID, r.mSubShapeID2)) return;
		if (hit && (r.mFraction > best.mFraction || (r.mFraction == best.mFraction && !(r.mBodyID < best.mBodyID)))) return;
		best = r;
		hit = true;
		UpdateEarlyOutFraction(min(GetEarlyOutFraction(), max(r.mFraction * (1 + 2 * FLT_EPSILON), FLT_MIN)));
	}
};
/// Origin, unit direction and distance. Writes the id, the distance, the point and the normal.
API int castRay(World *w) {
	Reader r;
	Vec3 from = r.v(), way = r.v();
	float length = r.f();
	ask.world = w;
	RayCastSettings s;
	s.SetBackFaceMode(EBackFaceMode::CollideWithBackFaces);
	Ray ray;
	w->system.GetNarrowPhaseQueryNoLock().CastRay(RRayCast(from, way * length), s, ray, {}, {}, ask);
	if (!ray.hit) return 0;
	float along = ray.best.mFraction * length;
	Vec3 point = from + way * along, normal = Vec3::sZero();
	// A ray that starts inside a solid has met no face.
	if (along > 0) {
		normal = w->body(nameOf(ray.best.mBodyID)).GetWorldSpaceSurfaceNormal(ray.best.mSubShapeID2, point);
		if (normal.Dot(way) > 0) normal = -normal;
	}
	output.clear();
	put(w->nameOf(ray.best.mBodyID, ray.best.mSubShapeID2)); put(along); put(point); put(normal);
	return 1;
}
static Mat44 middleOf(const Shape *shape, Vec3Arg at, QuatArg turn) { return Mat44::sRotationTranslation(turn, at + turn * shape->GetCenterOfMass()); }
/// Pose, unit direction and distance. Writes what `castRay` does.
API int castShape(World *w, uint32 id) {
	Reader r;
	Vec3 at = r.v();
	Quat turn = r.q();
	Vec3 way = r.v();
	float length = r.f();
	ask.world = w;
	Sweep hit = sweep(w, shapes[id], middleOf(shapes[id], at, turn), way, length, false);
	if (!hit.hit) return 0;
	output.clear();
	put(w->nameOf(hit.body, hit.part)); put(hit.along); put(hit.point); put(hit.normal);
	return 1;
}
template <class Base> struct All final : Base {
	std::set<uint32> ids;
	void AddHit(const typename Base::ResultType &r) override { if (ask.takes(r.mBodyID2, r.mSubShapeID2)) ids.insert(ask.world->nameOf(r.mBodyID2, r.mSubShapeID2)); }
};
template <> struct All<CollidePointCollector> final : CollidePointCollector {
	std::set<uint32> ids;
	void AddHit(const CollidePointResult &r) override { ids.insert(nameOf(r.mBodyID)); }
};
static int list(const std::set<uint32> &ids) {
	output.clear();
	for (uint32 id : ids) put(id);
	return int(ids.size());
}
API int overlap(World *w, uint32 id) {
	Reader r;
	Vec3 at = r.v();
	Quat turn = r.q();
	ask.world = w;
	CollideShapeSettings s;
	s.mBackFaceMode = EBackFaceMode::CollideWithBackFaces;
	All<CollideShapeCollector> all;
	w->system.GetNarrowPhaseQueryNoLock().CollideShape(shapes[id], Vec3::sOne(), middleOf(shapes[id], at, turn), s, at, all, {}, {}, ask);
	return list(all.ids);
}
API int pointIn(World *w) {
	Reader r;
	Vec3 at = r.v();
	ask.world = w;
	// A surface has no inside, and Jolt takes a point below an open one for a point in it.
	ask.surfaces = false;
	All<CollidePointCollector> all;
	w->system.GetNarrowPhaseQueryNoLock().CollidePoint(at, all, {}, {}, ask);
	ask.surfaces = true;
	return list(all.ids);
}

/// Writes the normal from `a` to `b`, the impulse, the number of points and the points, for each manifold.
API int manifolds(World *w, uint32 a, uint32 b) {
	auto resting = w->resting.find(pairOf(a, b));
	std::vector<Found> all = resting == w->resting.end() ? between(w, a, b) : resting->second;
	const bool first = w->body(a).GetID() < w->body(b).GetID();
	output.clear();
	for (const Found &f : all) {
		put(first ? f.normal : -f.normal); put(f.impulse); put(uint32(f.points.size()));
		for (Vec3 p : f.points) put(p);
	}
	return int(all.size());
}

API int lines(World *w) {
	// Only a shape that is no compound can say what its triangles are.
	struct Leaves final : TransformedShapeCollector {
		std::vector<TransformedShape> hits;
		void AddHit(const TransformedShape &shape) override { hits.push_back(shape); }
	};
	output.clear();
	BodyIDVector ids;
	w->system.GetBodies(ids);
	for (const BodyID &id : ids) {
		Leaves leaves;
		w->body(nameOf(id)).GetTransformedShape().CollectTransformedShapes(AABox::sBiggest(), leaves);
		for (const TransformedShape &shape : leaves.hits) {
			Shape::GetTrianglesContext context;
			shape.GetTrianglesStart(context, AABox::sBiggest(), RVec3::sZero());
			Float3 corners[3 * 64];
			while (int n = shape.GetTrianglesNext(context, 64, corners))
				for (int t = 0; t < n; t++) {
					StaticArray<Vec3, 3> face;
					for (int e = 0; e < 3; e++) face.push_back(Vec3(corners[3 * t + e]));
					if (!w->flat) for (int e = 0; e < 3; e++) { put(face[e]); put(face[(e + 1) % 3]); }
					else if (Side side = cut(face); side.any) for (Vec3 p : { side.from, side.to }) { put(p.GetX()); put(p.GetY()); }
				}
		}
	}
	return int(output.size());
}

#include "move.h"
